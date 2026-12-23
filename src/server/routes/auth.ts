import { Router } from 'express';
import { z } from 'zod';
import {
  createUser,
  extractBearerToken,
  issueToken,
  requireAuth,
  revokeToken,
  rowToUserProfile,
  updateUserProfile,
  verifyPassword,
  type AuthedRequest,
} from '../auth.js';
import { getDb } from '../db.js';
import { getPreferenceMemory, getContextualSuggestions } from '../commerce.js';

export const authRouter = Router();

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(4),
  name: z.string().min(1).max(80),
  city: z.string().optional(),
  address: z.string().optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().min(50).max(50000).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const profilePatchSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: z.string().optional(),
  address: z.string().min(3).max(200).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().min(50).max(50000).optional(),
});

authRouter.post('/signup', (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const db = getDb();
  const exists = db
    .prepare(`SELECT id FROM users WHERE email = ?`)
    .get(parsed.data.email.trim().toLowerCase());
  if (exists) {
    res.status(409).json({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists.' });
    return;
  }
  const user = createUser(parsed.data);
  const token = issueToken(user.id, 'web');
  res.status(201).json({ token, user });
});

authRouter.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM users WHERE email = ?`)
    .get(parsed.data.email.trim().toLowerCase()) as Record<string, unknown> | undefined;
  if (!row || !verifyPassword(parsed.data.password, String(row.password_hash))) {
    res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
    return;
  }
  const user = rowToUserProfile(row);
  const token = issueToken(user.id, 'web');
  res.json({ token, user });
});

authRouter.post('/logout', (req, res) => {
  const token = extractBearerToken(req);
  if (token) revokeToken(token);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  res.json({
    user,
    preferences: getPreferenceMemory(user),
    suggestions: getContextualSuggestions(user),
  });
});

authRouter.put('/profile', requireAuth, (req: AuthedRequest, res) => {
  const parsed = profilePatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const updated = updateUserProfile(req.user!.id, parsed.data);
  res.json({ user: updated });
});
