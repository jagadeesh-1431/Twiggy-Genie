
import 'dotenv/config';
import path from 'node:path';
import crypto from 'node:crypto';

export const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',

  // Database location (Render persistent disk can use /var/data)
  databasePath: path.resolve(
    process.cwd(),
    process.env.DATABASE_PATH || './data/twiggy.db'
  ),

  datasetDir: path.resolve(process.cwd(), './data/raw/twiggy_genie_v1'),

  sessionSecret:
    process.env.SESSION_SECRET ||
    crypto
      .createHash('sha256')
      .update(`twiggy-genie-dev-${process.cwd()}`)
      .digest('hex'),

  confirmationTtlSeconds: Number(
    process.env.CONFIRMATION_TTL_SECONDS || 600
  ),

  orderSimIntervalMs: Number(
    process.env.ORDER_SIM_INTERVAL_MS || 6000
  ),

  highValueThresholdInr: Number(
    process.env.HIGH_VALUE_THRESHOLD_INR || 2000
  ),

  deliveryFeeFlatInr: 29,
  freeDeliveryAboveInr: 399,
  taxRate: 0.05,
  avgSpeedKmPerHour: 22,
  pickupBufferMinutes: 3,

  // Optional LLM keys
  geminiApiKey:
    process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',

  groqApiKey: process.env.GROQ_API_KEY || '',
  groqModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',

  openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openrouterModel:
    process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',

  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
};

export function detectLlmProvider():
  | 'gemini'
  | 'groq'
  | 'openrouter'
  | 'openai'
  | 'builtin' {
  if (process.env.LLM_PROVIDER === 'builtin') return 'builtin';

  if (config.geminiApiKey) return 'gemini';
  if (config.groqApiKey) return 'groq';
  if (config.openrouterApiKey) return 'openrouter';
  if (config.openaiApiKey) return 'openai';

  return 'builtin';
}
