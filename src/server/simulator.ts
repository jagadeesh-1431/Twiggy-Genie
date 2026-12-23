import { EventEmitter } from 'node:events';
import { getDb } from './db.js';
import { config } from './config.js';
import { advanceOrderStatus } from './commerce.js';
import type { Order } from '../shared/types.js';

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(200);

export function emitOrderUpdate(order: Order): void {
  orderEvents.emit(`order:${order.id}`, order);
  orderEvents.emit(`user:${order.user_id}`, order);
}

let simTimer: NodeJS.Timeout | null = null;

export function startOrderSimulator(): void {
  if (simTimer) return;
  const intervalMs = Math.max(1500, config.orderSimIntervalMs);
  simTimer = setInterval(() => {
    try {
      const db = getDb();
      const active = db
        .prepare(
          `SELECT id, updated_at FROM orders
           WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')`
        )
        .all() as Array<{ id: string; updated_at: string }>;

      const now = Date.now();
      for (const row of active) {
        const ageMs = now - new Date(row.updated_at).getTime();
        if (ageMs >= intervalMs - 250) {
          advanceOrderStatus(row.id);
        }
      }
    } catch (err) {
      console.error('[simulator] tick error:', err);
    }
  }, Math.min(2000, intervalMs));
  simTimer.unref();
}

export function stopOrderSimulator(): void {
  if (simTimer) {
    clearInterval(simTimer);
    simTimer = null;
  }
}
