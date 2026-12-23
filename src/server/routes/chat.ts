import crypto from 'node:crypto';
import { Router } from 'express';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { getDb } from '../db.js';
import { runGenieTurn } from '../agent/genie.js';
import { viewCart } from '../commerce.js';
import type { ChatMessage } from '../../shared/types.js';

export const chatRouter = Router();
chatRouter.use(requireAuth);

function loadHistory(userId: string, sessionId = 'default'): ChatMessage[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM chat_messages WHERE user_id = ? AND session_id = ? ORDER BY created_at ASC LIMIT 60`
    )
    .all(userId, sessionId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    role: String(r.role) as 'user' | 'assistant',
    content: String(r.content),
    created_at: String(r.created_at),
    tool_calls: JSON.parse(String(r.tool_calls_json || '[]')),
    preview: r.preview_json ? JSON.parse(String(r.preview_json)) : null,
    order: r.order_json ? JSON.parse(String(r.order_json)) : null,
    meta: JSON.parse(String(r.meta_json || '{}')),
  }));
}

function saveMessage(userId: string, sessionId: string, msg: ChatMessage): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO chat_messages (id, user_id, session_id, role, content, tool_calls_json, preview_json, order_json, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    msg.id,
    userId,
    sessionId,
    msg.role,
    msg.content,
    JSON.stringify(msg.tool_calls || []),
    msg.preview ? JSON.stringify(msg.preview) : null,
    msg.order ? JSON.stringify(msg.order) : null,
    JSON.stringify(msg.meta || {}),
    msg.created_at
  );
}

chatRouter.get('/history', (req: AuthedRequest, res) => {
  const sessionId = typeof req.query.session_id === 'string' ? req.query.session_id : 'default';
  res.json({ messages: loadHistory(req.user!.id, sessionId) });
});

chatRouter.delete('/history', (req: AuthedRequest, res) => {
  const sessionId = typeof req.query.session_id === 'string' ? req.query.session_id : 'default';
  getDb()
    .prepare(`DELETE FROM chat_messages WHERE user_id = ? AND session_id = ?`)
    .run(req.user!.id, sessionId);
  res.json({ ok: true });
});

// G1: Streaming SSE chat endpoint with live tool-call trace
chatRouter.post('/', async (req: AuthedRequest, res) => {
  const user = req.user!;
  const bearerToken = req.bearerToken!;
  const message = String(req.body?.message || '').trim();
  const sessionId = String(req.body?.session_id || 'default');
  if (!message) {
    res.status(400).json({ error: 'EMPTY_MESSAGE', message: 'Message cannot be empty.' });
    return;
  }

  const history = loadHistory(user.id, sessionId);
  const userMsg: ChatMessage = {
    id: `msg_${crypto.randomBytes(5).toString('hex')}`,
    role: 'user',
    content: message,
    created_at: new Date().toISOString(),
  };
  saveMessage(user.id, sessionId, userMsg);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const result = await runGenieTurn({
      user,
      bearerToken,
      userMessage: message,
      history,
      onToolStart: (t) => send('tool_start', t),
      onToolEnd: (t) => send('tool_end', t),
    });

    // Stream reply in small readable chunks for smooth live streaming UX
    const words = result.reply.split(/(\s+)/);
    const chunkSize = 4;
    for (let i = 0; i < words.length; i += chunkSize) {
      const delta = words.slice(i, i + chunkSize).join('');
      send('token', { delta });
      await new Promise((r) => setTimeout(r, 14));
    }

    const latestCart = result.cart || viewCart(user);
    send('cart', { cart: latestCart });
    if (result.preview) send('preview', { preview: result.preview });
    if (result.order) send('order', { order: result.order });

    const assistantMsg: ChatMessage = {
      id: `msg_${crypto.randomBytes(5).toString('hex')}`,
      role: 'assistant',
      content: result.reply,
      created_at: new Date().toISOString(),
      tool_calls: result.toolCalls,
      preview: result.preview,
      order: result.order,
      meta: result.meta,
    };
    saveMessage(user.id, sessionId, assistantMsg);
    send('done', { message: assistantMsg });
  } catch (err) {
    send('error', { message: err instanceof Error ? err.message : String(err) });
  } finally {
    res.end();
  }
});
