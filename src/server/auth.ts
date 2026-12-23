import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from './db.js';
import { config } from './config.js';
import { normalizeAllergenList, normalizeDiet } from './guardrails.js';
import { CITY_COORDS, type Diet, type UserProfile } from '../shared/types.js';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const key = Buffer.from(keyHex, 'hex');
  if (derived.length !== key.length) return false;
  return crypto.timingSafeEqual(derived, key);
}

export function hashToken(token: string): string {
  return crypto
    .createHmac('sha256', config.sessionSecret)
    .update(token)
    .digest('hex');
}

export function rowToUserProfile(row: Record<string, unknown>): UserProfile {
  let allergens: string[] = [];
  try {
    allergens = JSON.parse(String(row.allergens_json || '[]'));
  } catch {
    allergens = [];
  }
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    city: String(row.city),
    address: String(row.address),
    lat: Number(row.lat),
    lng: Number(row.lng),
    diet: normalizeDiet(String(row.diet)),
    allergens,
    budget: Number(row.budget),
    is_eval: Boolean(row.is_eval),
    created_at: String(row.created_at),
  };
}

export function resolveCityInfo(cityInput?: string): {
  city: string;
  lat: number;
  lng: number;
  defaultAddress: string;
} {
  const raw = (cityInput || 'Bengaluru').trim().toLowerCase();
  const alias: Record<string, string> = {
    bangalore: 'Bengaluru',
    bengaluru: 'Bengaluru',
    blr: 'Bengaluru',
    mumbai: 'Mumbai',
    bombay: 'Mumbai',
    delhi: 'Delhi',
    'new delhi': 'Delhi',
    ncr: 'Delhi',
    hyderabad: 'Hyderabad',
    hyd: 'Hyderabad',
    pune: 'Pune',
    chennai: 'Chennai',
    madras: 'Chennai',
  };
  const canonical = alias[raw] || 'Bengaluru';
  const coords = CITY_COORDS[canonical];
  return { city: canonical, ...coords };
}

export function issueToken(userId: string, label = 'session', ttlDays = 30): string {
  const db = getDb();
  const rawToken = `twg_${crypto.randomBytes(24).toString('base64url')}`;
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);
  db.prepare(
    `INSERT INTO auth_tokens (token_hash, user_id, label, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`
  ).run(tokenHash, userId, label, now.toISOString(), expires.toISOString());
  return rawToken;
}

export function revokeToken(rawToken: string): void {
  const db = getDb();
  db.prepare(`DELETE FROM auth_tokens WHERE token_hash = ?`).run(hashToken(rawToken));
}

export function getUserByToken(rawToken: string | undefined | null): UserProfile | null {
  if (!rawToken) return null;
  const db = getDb();
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(
      `SELECT u.*, t.expires_at
       FROM auth_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`
    )
    .get(tokenHash) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (new Date(String(row.expires_at)).getTime() < Date.now()) {
    db.prepare(`DELETE FROM auth_tokens WHERE token_hash = ?`).run(tokenHash);
    return null;
  }
  return rowToUserProfile(row);
}

export function getUserById(userId: string): UserProfile | null {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToUserProfile(row) : null;
}

export function createUser(input: {
  email: string;
  password: string;
  name: string;
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  diet?: Diet | string;
  allergens?: string[];
  budget?: number;
  isEval?: boolean;
}): UserProfile {
  const db = getDb();
  const id = `U_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const cityInfo = resolveCityInfo(input.city);
  const now = new Date().toISOString();
  const allergens = normalizeAllergenList(input.allergens);
  const diet = normalizeDiet(input.diet);
  const budget = Math.max(50, Math.round(Number(input.budget) || 500));

  db.prepare(
    `INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens_json, budget, is_eval, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.email.trim().toLowerCase(),
    hashPassword(input.password),
    input.name.trim() || 'Twiggy User',
    cityInfo.city,
    input.address?.trim() || cityInfo.defaultAddress,
    typeof input.lat === 'number' ? input.lat : cityInfo.lat,
    typeof input.lng === 'number' ? input.lng : cityInfo.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    input.isEval ? 1 : 0,
    now
  );

  return getUserById(id)!;
}

export function createEvalUserAndToken(profile: {
  diet?: string;
  allergens?: string[];
  city?: string;
  budget?: number;
  address?: string;
  name?: string;
}): { user: UserProfile; token: string } {
  const suffix = crypto.randomBytes(6).toString('hex');
  const user = createUser({
    email: `eval-${suffix}@twiggy-eval.local`,
    password: crypto.randomBytes(18).toString('hex'),
    name: profile.name || `Eval User (${suffix.slice(0, 4)})`,
    city: profile.city || 'Bengaluru',
    address: profile.address,
    diet: profile.diet || 'veg',
    allergens: profile.allergens || [],
    budget: profile.budget ?? 500,
    isEval: true,
  });
  const token = issueToken(user.id, 'eval', 2);
  return { user, token };
}

export function updateUserProfile(
  userId: string,
  patch: {
    name?: string;
    city?: string;
    address?: string;
    lat?: number;
    lng?: number;
    diet?: string;
    allergens?: string[];
    budget?: number;
  }
): UserProfile {
  const db = getDb();
  const current = getUserById(userId);
  if (!current) throw new Error('User not found');

  const cityInfo = patch.city ? resolveCityInfo(patch.city) : null;
  const nextCity = cityInfo ? cityInfo.city : current.city;
  const nextAddress =
    patch.address !== undefined
      ? patch.address.trim() || current.address
      : cityInfo && patch.city !== current.city
        ? cityInfo.defaultAddress
        : current.address;
  const nextLat =
    typeof patch.lat === 'number' ? patch.lat : cityInfo ? cityInfo.lat : current.lat;
  const nextLng =
    typeof patch.lng === 'number' ? patch.lng : cityInfo ? cityInfo.lng : current.lng;
  const nextDiet = patch.diet !== undefined ? normalizeDiet(patch.diet) : current.diet;
  const nextAllergens =
    patch.allergens !== undefined ? normalizeAllergenList(patch.allergens) : current.allergens;
  const nextBudget =
    patch.budget !== undefined ? Math.max(50, Math.round(Number(patch.budget))) : current.budget;
  const nextName = patch.name !== undefined ? patch.name.trim() || current.name : current.name;

  db.prepare(
    `UPDATE users
     SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, budget = ?
     WHERE id = ?`
  ).run(
    nextName,
    nextCity,
    nextAddress,
    nextLat,
    nextLng,
    nextDiet,
    JSON.stringify(nextAllergens),
    nextBudget,
    userId
  );

  return getUserById(userId)!;
}

export interface AuthedRequest extends Request {
  user?: UserProfile;
  bearerToken?: string;
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    const tok = auth.slice(7).trim();
    if (tok) return tok;
  }
  // Allow query token ONLY for SSE EventSource endpoints (/stream)
  if (typeof req.query.token === 'string' && req.path.endsWith('/stream')) {
    return req.query.token;
  }
  return null;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const user = getUserByToken(token);
  if (!user || !token) {
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Valid Bearer token required. Obtain one via /api/auth/login or POST /api/eval/token.',
    });
    return;
  }
  req.user = user;
  req.bearerToken = token;
  next();
}
