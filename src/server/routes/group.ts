import { Router, type Response } from 'express';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { GuardrailError } from '../guardrails.js';
import {
  addGroupOrderItem,
  createGroupOrder,
  getGroupOrder,
  importGroupOrderToHostCart,
} from '../groupOrders.js';
import { getMenu } from '../commerce.js';
import { getDb } from '../db.js';
import { rowToUserProfile } from '../auth.js';

export const groupRouter = Router();

function sendError(res: Response, err: unknown): void {
  if (err instanceof GuardrailError) {
    res.status(err.statusCode).json({
      error: err.code,
      guardrail: err.guardrail,
      message: err.message,
      ...err.details,
    });
    return;
  }
  res.status(500).json({ error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) });
}

// Host creates a shareable group order
groupRouter.post('/', requireAuth, (req: AuthedRequest, res) => {
  try {
    const { restaurant_id, diet_policy, blocked_allergens } = req.body || {};
    const group = createGroupOrder(req.user!, String(restaurant_id || ''), {
      diet_policy,
      blocked_allergens,
    });
    res.status(201).json({ group, share_path: `/?group=${group.code}` });
  } catch (err) {
    sendError(res, err);
  }
});

// Public read for friends opening the shared link
groupRouter.get('/:code', (req, res) => {
  try {
    const group = getGroupOrder(String(req.params.code));
    const hostRow = getDb().prepare(`SELECT * FROM users WHERE id = ?`).get(group.host_user_id) as Record<string, unknown>;
    const hostPolicyUser = {
      ...rowToUserProfile(hostRow),
      diet: group.diet_policy,
      allergens: group.blocked_allergens,
    };
    const menu = getMenu(hostPolicyUser, group.restaurant_id);
    res.json({ group, menu: menu.dishes });
  } catch (err) {
    sendError(res, err);
  }
});

// Friend adds an item via shared link (enforces group diet & allergen policy!)
groupRouter.post('/:code/items', (req, res) => {
  try {
    const { participant_name, dish_id, quantity } = req.body || {};
    const group = addGroupOrderItem(
      String(req.params.code),
      String(participant_name || 'Friend'),
      String(dish_id || ''),
      Number(quantity ?? 1)
    );
    res.status(201).json({ group });
  } catch (err) {
    sendError(res, err);
  }
});

// Host imports group items into their cart for preview & checkout
groupRouter.post('/:code/import', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cart = importGroupOrderToHostCart(req.user!, String(req.params.code));
    res.json({ cart });
  } catch (err) {
    sendError(res, err);
  }
});
