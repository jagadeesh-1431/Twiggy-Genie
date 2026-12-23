import { config } from '../config.js';
import type { McpToolDef } from './mcpClient.js';

export interface LlmTurnResult {
  text: string;
  toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  rawGeminiParts?: Array<Record<string, unknown>>;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}

export interface LlmMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  rawGeminiParts?: Array<Record<string, unknown>>;
}

const PRICING_PER_1M: Record<string, { in: number; out: number }> = {
  'gemini-3.5-flash-lite': { in: 0.1, out: 0.4 },
  'gemini-2.5-flash': { in: 0.15, out: 0.6 },
  'llama-3.3-70b-versatile': { in: 0.59, out: 0.79 },
  'openai/gpt-4o-mini': { in: 0.15, out: 0.6 },
  'gpt-4o-mini': { in: 0.15, out: 0.6 },
};

function estimateCost(model: string, inputTokens: number, outputTokens: number): number {
  const rate = PRICING_PER_1M[model] || { in: 0.2, out: 0.8 };
  return (inputTokens * rate.in + outputTokens * rate.out) / 1_000_000;
}

const GEMINI_ALLOWED_SCHEMA_KEYS = new Set([
  'type',
  'format',
  'description',
  'nullable',
  'enum',
  'properties',
  'required',
  'items',
  'minimum',
  'maximum',
  'minItems',
  'maxItems',
  'minLength',
  'maxLength',
  'anyOf',
]);

function sanitizeSchemaForGemini(schema: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'exclusiveMinimum' && typeof v === 'number') {
      if (out.minimum === undefined) out.minimum = v;
      continue;
    }
    if (k === 'exclusiveMaximum' && typeof v === 'number') {
      if (out.maximum === undefined) out.maximum = v;
      continue;
    }
    if (!GEMINI_ALLOWED_SCHEMA_KEYS.has(k)) continue;
    if (k === 'properties' && v && typeof v === 'object') {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        if (pv && typeof pv === 'object') {
          props[pk] = sanitizeSchemaForGemini(pv as Record<string, unknown>);
        }
      }
      if (Object.keys(props).length > 0) {
        out.properties = props;
      }
    } else if (k === 'items' && v && typeof v === 'object') {
      out.items = sanitizeSchemaForGemini(v as Record<string, unknown>);
    } else if (k === 'anyOf' && Array.isArray(v)) {
      out.anyOf = v
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .map(sanitizeSchemaForGemini);
    } else if (k === 'required' && Array.isArray(v)) {
      if (v.length > 0) out.required = v;
    } else {
      out[k] = v;
    }
  }
  if (!out.type && !out.anyOf) out.type = 'object';
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function parseRetryDelayMs(errText: string, attempt: number): number {
  const m = errText.match(/"retryDelay"\s*:\s*"([\d.]+)s"/i) || errText.match(/retry in ([\d.]+)s/i);
  if (m) {
    const secs = Number(m[1]);
    if (Number.isFinite(secs) && secs > 0) return Math.min(65000, Math.ceil(secs * 1000) + 500);
  }
  return Math.min(30000, 4000 * 2 ** attempt);
}

async function fetchWithRetry(url: string, init: RequestInit, providerLabel: string): Promise<Response> {
  const maxRetries = 4;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const resp = await fetch(url, init);
    if (resp.status !== 429 || attempt === maxRetries) return resp;
    const bodyText = await resp.text();
    const waitMs = parseRetryDelayMs(bodyText, attempt);
    console.warn(`[llm] ${providerLabel} returned 429 rate limit, retrying in ${Math.round(waitMs / 1000)}s (attempt ${attempt + 1}/${maxRetries})...`);
    await sleep(waitMs);
  }
  return fetch(url, init);
}

export async function callGemini(
  systemPrompt: string,
  messages: LlmMessage[],
  tools: McpToolDef[]
): Promise<LlmTurnResult> {
  const model = config.geminiModel;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;

  const contents: Array<Record<string, unknown>> = [];
  for (const m of messages) {
    if (m.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: m.content }] });
    } else if (m.role === 'assistant') {
      if (m.rawGeminiParts && m.rawGeminiParts.length > 0) {
        contents.push({ role: 'model', parts: m.rawGeminiParts });
      } else {
        const parts: Array<Record<string, unknown>> = [];
        if (m.content) parts.push({ text: m.content });
        for (const tc of m.toolCalls || []) {
          parts.push({ functionCall: { name: tc.name, args: tc.args } });
        }
        contents.push({ role: 'model', parts: parts.length ? parts : [{ text: '' }] });
      }
    } else if (m.role === 'tool') {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(m.content);
      } catch {
        parsed = { text: m.content };
      }
      const fnRespPart = { functionResponse: { name: m.toolName || 'tool', response: parsed } };
      const prev = contents[contents.length - 1];
      if (
        prev &&
        prev.role === 'user' &&
        Array.isArray(prev.parts) &&
        (prev.parts as Array<Record<string, unknown>>).every((p) => 'functionResponse' in p)
      ) {
        (prev.parts as Array<Record<string, unknown>>).push(fnRespPart);
      } else {
        contents.push({
          role: 'user',
          parts: [fnRespPart],
        });
      }
    }
  }

  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents,
    tools: [
      {
        functionDeclarations: tools.map((t) => {
          const params = sanitizeSchemaForGemini(t.inputSchema);
          const decl: Record<string, unknown> = {
            name: t.name,
            description: t.description,
          };
          if (params.properties && Object.keys(params.properties as Record<string, unknown>).length > 0) {
            decl.parameters = params;
          }
          return decl;
        }),
      },
    ],
    generationConfig: { temperature: 0.2 },
  };

  const resp = await fetchWithRetry(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    'gemini'
  );
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Gemini API ${resp.status}: ${errText.slice(0, 300)}`);
  }
  const json = (await resp.json()) as Record<string, unknown>;
  const candidates = (json.candidates as Array<Record<string, unknown>>) || [];
  const parts =
    ((candidates[0]?.content as Record<string, unknown> | undefined)?.parts as Array<
      Record<string, unknown>
    >) || [];

  const textParts: string[] = [];
  const toolCalls: LlmTurnResult['toolCalls'] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (typeof p.text === 'string') textParts.push(p.text);
    if (p.functionCall && typeof p.functionCall === 'object') {
      const fc = p.functionCall as Record<string, unknown>;
      toolCalls.push({
        id: `fc_${Date.now()}_${i}`,
        name: String(fc.name),
        args: (fc.args as Record<string, unknown>) || {},
      });
    }
  }

  const usage = (json.usageMetadata as Record<string, unknown>) || {};
  const inputTokens = Number(usage.promptTokenCount || 0);
  const outputTokens = Number(usage.candidatesTokenCount || 0);

  return {
    text: textParts.join('\n').trim(),
    toolCalls,
    rawGeminiParts: parts,
    inputTokens,
    outputTokens,
    estimatedCostUsd: estimateCost(model, inputTokens, outputTokens),
  };
}

export async function callOpenAiCompatible(
  provider: 'groq' | 'openrouter' | 'openai',
  systemPrompt: string,
  messages: LlmMessage[],
  tools: McpToolDef[]
): Promise<LlmTurnResult> {
  const settings = {
    groq: {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: config.groqApiKey,
      model: config.groqModel,
    },
    openrouter: {
      url: 'https://openrouter.ai/api/v1/chat/completions',
      key: config.openrouterApiKey,
      model: config.openrouterModel,
    },
    openai: {
      url: 'https://api.openai.com/v1/chat/completions',
      key: config.openaiApiKey,
      model: config.openaiModel,
    },
  }[provider];

  const oaiMessages: Array<Record<string, unknown>> = [{ role: 'system', content: systemPrompt }];
  for (const m of messages) {
    if (m.role === 'user') {
      oaiMessages.push({ role: 'user', content: m.content });
    } else if (m.role === 'assistant') {
      const obj: Record<string, unknown> = { role: 'assistant', content: m.content || null };
      if (m.toolCalls && m.toolCalls.length > 0) {
        obj.tool_calls = m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.args) },
        }));
      }
      oaiMessages.push(obj);
    } else if (m.role === 'tool') {
      oaiMessages.push({
        role: 'tool',
        tool_call_id: m.toolCallId || 'call_0',
        content: m.content,
      });
    }
  }

  const resp = await fetchWithRetry(
    settings.url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.key}`,
      },
      body: JSON.stringify({
        model: settings.model,
        temperature: 0.2,
        messages: oaiMessages,
        tools: tools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.inputSchema,
          },
        })),
      }),
    },
    provider
  );

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`${provider} API ${resp.status}: ${errText.slice(0, 300)}`);
  }

  const json = (await resp.json()) as Record<string, unknown>;
  const choices = (json.choices as Array<Record<string, unknown>>) || [];
  const msg = (choices[0]?.message as Record<string, unknown>) || {};
  const rawCalls = (msg.tool_calls as Array<Record<string, unknown>>) || [];

  const toolCalls = rawCalls.map((tc, i) => {
    const fn = (tc.function as Record<string, unknown>) || {};
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(String(fn.arguments || '{}'));
    } catch {
      args = {};
    }
    return {
      id: String(tc.id || `tc_${i}`),
      name: String(fn.name),
      args,
    };
  });

  const usage = (json.usage as Record<string, unknown>) || {};
  const inputTokens = Number(usage.prompt_tokens || 0);
  const outputTokens = Number(usage.completion_tokens || 0);

  return {
    text: String(msg.content || '').trim(),
    toolCalls,
    inputTokens,
    outputTokens,
    estimatedCostUsd: estimateCost(settings.model, inputTokens, outputTokens),
  };
}
