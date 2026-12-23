import { Router } from 'express';
import { z } from 'zod';
import { createEvalUserAndToken } from '../auth.js';

export const evalRouter = Router();

const evalTokenSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
  allergens: z.array(z.string()).default([]),
  city: z.string().default('Bengaluru'),
  budget: z.number().positive().default(500),
  address: z.string().optional(),
  name: z.string().optional(),
});

/**
 * Required automated test contract:
 * POST /api/eval/token
 * Body: {"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}
 * Returns: {"token": "...", "user": {...}}
 */
evalRouter.post('/token', (req, res) => {
  const parsed = evalTokenSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: 'Expected {"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500}',
      details: parsed.error.flatten(),
    });
    return;
  }
  const { user, token } = createEvalUserAndToken(parsed.data);
  res.status(201).json({ token, user });
});
