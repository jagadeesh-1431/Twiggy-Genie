import { Router, type Response } from 'express';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { GuardrailError } from '../guardrails.js';
import {
  addToCart,
  advanceOrderStatus,
  cancelOrder,
  clearCart,
  getContextualSuggestions,
  getMenu,
  listOrders,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart,
} from '../commerce.js';
import { orderEvents } from '../simulator.js';
import type { Diet, Order } from '../../shared/types.js';

export const commerceRouter = Router();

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
  res.status(500).json({
    error: 'INTERNAL_ERROR',
    message: err instanceof Error ? err.message : 'Unexpected server error',
  });
}

commerceRouter.use(requireAuth);

commerceRouter.get('/suggestions', (req: AuthedRequest, res) => {
  res.json(getContextualSuggestions(req.user!));
});

commerceRouter.get('/restaurants', (req: AuthedRequest, res) => {
  try {
    const q = req.query;
    const result = searchRestaurants(req.user!, {
      city: typeof q.city === 'string' ? q.city : undefined,
      query: typeof q.query === 'string' ? q.query : undefined,
      cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
      veg_only: q.veg_only === 'true' || q.veg_only === '1',
      jain_only: q.jain_only === 'true' || q.jain_only === '1',
      diet: typeof q.diet === 'string' ? (q.diet as Diet) : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_rating: q.min_rating ? Number(q.min_rating) : undefined,
      max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
      min_spice: q.min_spice !== undefined ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice !== undefined ? Number(q.max_spice) : undefined,
      exclude_allergens:
        typeof q.exclude_allergens === 'string'
          ? q.exclude_allergens.split(',').filter(Boolean)
          : undefined,
      open_only: q.open_only === 'true' || q.open_only === '1',
      limit: q.limit ? Number(q.limit) : 20,
    });
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get('/restaurants/:id/menu', (req: AuthedRequest, res) => {
  try {
    const q = req.query;
    const result = getMenu(req.user!, String(req.params.id), {
      query: typeof q.query === 'string' ? q.query : undefined,
      safe_only: q.safe_only === 'true' || q.safe_only === '1',
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_spice: q.min_spice !== undefined ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice !== undefined ? Number(q.max_spice) : undefined,
      max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
    });
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get('/cart', (req: AuthedRequest, res) => {
  res.json({ cart: viewCart(req.user!) });
});

commerceRouter.post('/cart/items', (req: AuthedRequest, res) => {
  try {
    const { dish_id, quantity, clear_existing } = req.body || {};
    const cart = addToCart(req.user!, String(dish_id || ''), Number(quantity ?? 1), Boolean(clear_existing));
    res.status(201).json({ cart });
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.put('/cart/items/:dishId', (req: AuthedRequest, res) => {
  try {
    const cart = updateCartItem(req.user!, String(req.params.dishId), Number(req.body?.quantity ?? 0));
    res.json({ cart });
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.delete('/cart/items/:dishId', (req: AuthedRequest, res) => {
  try {
    const cart = removeFromCart(req.user!, String(req.params.dishId));
    res.json({ cart });
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.delete('/cart', (req: AuthedRequest, res) => {
  res.json({ cart: clearCart(req.user!) });
});

commerceRouter.post('/orders/preview', (req: AuthedRequest, res) => {
  try {
    res.json(previewOrder(req.user!));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.post('/orders', (req: AuthedRequest, res) => {
  try {
    const { confirmation_id, high_value_confirmed } = req.body || {};
    const order = placeOrder(req.user!, confirmation_id, Boolean(high_value_confirmed));
    res.status(201).json({ order });
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get('/orders', (req: AuthedRequest, res) => {
  res.json({ orders: listOrders(req.user!) });
});

commerceRouter.get('/orders/:id', (req: AuthedRequest, res) => {
  try {
    res.json({ order: trackOrder(req.user!, String(req.params.id)) });
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.post('/orders/:id/cancel', (req: AuthedRequest, res) => {
  try {
    const order = cancelOrder(req.user!, String(req.params.id), req.body?.reason);
    res.json({ order });
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.post('/orders/:id/advance', (req: AuthedRequest, res) => {
  try {
    const owned = trackOrder(req.user!, String(req.params.id));
    const updated = advanceOrderStatus(owned.id, 'Manually advanced via simulator control.');
    res.json({ order: updated });
  } catch (err) {
    sendError(res, err);
  }
});

// G3: Live order tracking via SSE
commerceRouter.get('/orders/:id/stream', (req: AuthedRequest, res) => {
  try {
    const initial = trackOrder(req.user!, String(req.params.id));
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (order: Order) => {
      res.write(`event: order\ndata: ${JSON.stringify(order)}\n\n`);
    };
    send(initial);

    const listener = (order: Order) => {
      if (order.user_id !== req.user!.id) return;
      send(order);
      if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
        cleanup();
        res.end();
      }
    };

    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15000);

    const cleanup = () => {
      clearInterval(heartbeat);
      orderEvents.off(`order:${initial.id}`, listener);
    };

    orderEvents.on(`order:${initial.id}`, listener);
    req.on('close', cleanup);
  } catch (err) {
    sendError(res, err);
  }
});
