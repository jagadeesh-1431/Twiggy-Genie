
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { config, detectLlmProvider } from './config.js';
import { ensureSeeded } from './seed.js';
import { authRouter } from './routes/auth.js';
import { evalRouter } from './routes/eval.js';
import { commerceRouter } from './routes/commerce.js';
import { chatRouter } from './routes/chat.js';
import { groupRouter } from './routes/group.js';
import { handleMcpRequest } from './mcp/server.js';
import { startOrderSimulator } from './simulator.js';

export function createApp() {
  ensureSeeded();

  const app = express();

  // Allow requests from the configured frontend origins
  const allowedOrigins = (
    process.env.CORS_ORIGIN || 'http://localhost:5173'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error('Not allowed by CORS'));
        }
      },
    })
  );

  app.use(express.json({ limit: '1mb' }));

  // Health & discovery
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'twiggy-genie',
      mcp_endpoint: '/mcp',
      eval_token_endpoint: '/api/eval/token',
      llm_provider: detectLlmProvider(),
      high_value_threshold_inr: config.highValueThresholdInr,
    });
  });

  // Required automated test contract: POST /api/eval/token
  app.use('/api/eval', evalRouter);

  // Auth, chat, and group orders
  // Group order GET/add are intentionally public via share code
  app.use('/api/auth', authRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api/group-orders', groupRouter);

  // Commerce REST API (protected by requireAuth)
  app.use('/api', commerceRouter);

  // Remote Streamable HTTP MCP Server endpoint
  app.all('/mcp', (req, res) => {
    handleMcpRequest(req, res).catch((err) => {
      console.error('[mcp] unhandled error:', err);

      if (!res.headersSent) {
        res.status(500).json({ error: 'MCP_ERROR' });
      }
    });
  });

  // Serve built React web app in production
  const webDist = path.resolve(process.cwd(), 'dist/web');

  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));

    app.get(/^(?!\/api|\/mcp).*/, (_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  return app;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const app = createApp();

  startOrderSimulator();

  app.listen(config.port, config.host, () => {
    console.log(
      `Twiggy Genie server running at http://localhost:${config.port} (MCP: /mcp, Eval token: POST /api/eval/token, LLM: ${detectLlmProvider()})`
    );
  });
}
