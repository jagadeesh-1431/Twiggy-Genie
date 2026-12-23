import crypto from 'node:crypto';
import { getDb } from './db.js';
import { GuardrailError, assertDishSafeForUser, assertRestaurantOpen, normalizeAllergenList, normalizeDiet } from './guardrails.js';
import { addToCart, getDishWithRestaurant } from './commerce.js';
import type { GroupOrder, GroupOrderParticipantItem, UserProfile, VegType } from '../shared/types.js';

export function createGroupOrder(
  host: UserProfile,
  restaurantId: string,
  options?: { diet_policy?: string; blocked_allergens?: string[] }
): GroupOrder {
  const db = getDb();
  const rRow = db
    .prepare(`SELECT * FROM restaurants WHERE id = ?`)
    .get(restaurantId.trim().toUpperCase()) as Record<string, unknown> | undefined;
  if (!rRow) {
    throw new GuardrailError('RESTAURANT_NOT_FOUND', 'closed', `Restaurant "${restaurantId}" not found.`, {}, 404);
  }
  assertRestaurantOpen({
    id: String(rRow.id),
    name: String(rRow.name),
    is_open: Boolean(rRow.is_open),
  });

  const code = `grp-${crypto.randomBytes(3).toString('hex')}`;
  const dietPolicy = options?.diet_policy ? normalizeDiet(options.diet_policy) : host.diet;
  const blockedAllergens = normalizeAllergenList([
    ...host.allergens,
    ...(options?.blocked_allergens || []),
  ]);

  db.prepare(
    `INSERT INTO group_orders (code, host_user_id, restaurant_id, city, diet_policy, blocked_allergens_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?)`
  ).run(
    code,
    host.id,
    String(rRow.id),
    String(rRow.city),
    dietPolicy,
    JSON.stringify(blockedAllergens),
    new Date().toISOString()
  );

  return getGroupOrder(code);
}

export function getGroupOrder(code: string): GroupOrder {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT g.*, u.name AS host_name, r.name AS restaurant_name
       FROM group_orders g
       JOIN users u ON u.id = g.host_user_id
       JOIN restaurants r ON r.id = g.restaurant_id
       WHERE g.code = ?`
    )
    .get(code.trim().toLowerCase()) as Record<string, unknown> | undefined;

  if (!row) {
    throw new GuardrailError('GROUP_NOT_FOUND', 'confirmation', `Group order "${code}" not found.`, {}, 404);
  }

  const itemRows = db
    .prepare(
      `SELECT gi.*, d.name AS dish_name, d.veg_type, d.jain_friendly, d.allergens_json, d.price
       FROM group_order_items gi
       JOIN dishes d ON d.id = gi.dish_id
       WHERE gi.group_code = ?
       ORDER BY gi.added_at ASC`
    )
    .all(String(row.code)) as Array<Record<string, unknown>>;

  const items: GroupOrderParticipantItem[] = itemRows.map((i) => {
    const unitPrice = Number(i.price);
    const qty = Number(i.quantity);
    let allergens: string[] = [];
    try {
      allergens = JSON.parse(String(i.allergens_json || '[]'));
    } catch {
      allergens = [];
    }
    return {
      participant_name: String(i.participant_name),
      dish_id: String(i.dish_id),
      dish_name: String(i.dish_name),
      veg_type: String(i.veg_type) as VegType,
      jain_friendly: Boolean(i.jain_friendly),
      allergens,
      unit_price: unitPrice,
      quantity: qty,
      line_total: unitPrice * qty,
      added_at: String(i.added_at),
    };
  });

  let blockedAllergens: string[] = [];
  try {
    blockedAllergens = JSON.parse(String(row.blocked_allergens_json || '[]'));
  } catch {
    blockedAllergens = [];
  }

  return {
    code: String(row.code),
    host_user_id: String(row.host_user_id),
    host_name: String(row.host_name),
    restaurant_id: String(row.restaurant_id),
    restaurant_name: String(row.restaurant_name),
    city: String(row.city),
    diet_policy: normalizeDiet(String(row.diet_policy)),
    blocked_allergens: blockedAllergens,
    status: String(row.status) as GroupOrder['status'],
    items,
    total: items.reduce((s, i) => s + i.line_total, 0),
    created_at: String(row.created_at),
  };
}

export function addGroupOrderItem(
  code: string,
  participantName: string,
  dishId: string,
  quantity = 1
): GroupOrder {
  const group = getGroupOrder(code);
  if (group.status !== 'OPEN') {
    throw new GuardrailError('GROUP_LOCKED', 'confirmation', 'This group order is no longer accepting items.');
  }
  const found = getDishWithRestaurant(dishId);
  if (!found) {
    throw new GuardrailError('DISH_NOT_FOUND', 'diet', `Dish "${dishId}" not found.`, {}, 404);
  }
  if (String(found.dishRow.restaurant_id) !== group.restaurant_id) {
    throw new GuardrailError(
      'WRONG_RESTAURANT',
      'budget',
      `Please pick a dish from ${group.restaurant_name} (${group.restaurant_id}).`
    );
  }
  assertRestaurantOpen({
    id: String(found.restRow.id),
    name: String(found.restRow.name),
    is_open: Boolean(found.restRow.is_open),
  });
  let allergens: string[] = [];
  try {
    allergens = JSON.parse(String(found.dishRow.allergens_json || '[]'));
  } catch {
    allergens = [];
  }
  assertDishSafeForUser(
    { diet: group.diet_policy, allergens: group.blocked_allergens },
    {
      id: String(found.dishRow.id),
      name: String(found.dishRow.name),
      veg_type: String(found.dishRow.veg_type) as VegType,
      jain_friendly: Boolean(found.dishRow.jain_friendly),
      allergens,
    }
  );

  const db = getDb();
  const qty = Math.min(20, Math.max(1, Math.floor(quantity)));
  db.prepare(
    `INSERT INTO group_order_items (group_code, participant_name, dish_id, quantity, added_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(group.code, participantName.trim() || 'Friend', String(found.dishRow.id), qty, new Date().toISOString());

  return getGroupOrder(group.code);
}

export function importGroupOrderToHostCart(host: UserProfile, code: string) {
  const group = getGroupOrder(code);
  if (group.host_user_id !== host.id) {
    throw new GuardrailError('FORBIDDEN', 'confirmation', 'Only the group host can import items to their cart.', {}, 403);
  }
  if (group.items.length === 0) {
    throw new GuardrailError('EMPTY_GROUP', 'confirmation', 'No items in this group order yet.');
  }
  let summary = null;
  for (let idx = 0; idx < group.items.length; idx++) {
    const item = group.items[idx];
    summary = addToCart(host, item.dish_id, item.quantity, idx === 0);
  }
  getDb().prepare(`UPDATE group_orders SET status = 'LOCKED' WHERE code = ?`).run(group.code);
  return summary;
}
