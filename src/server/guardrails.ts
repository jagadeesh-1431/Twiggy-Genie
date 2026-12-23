import crypto from 'node:crypto';
import type { CartItem, Diet, VegType } from '../shared/types.js';
import { config } from './config.js';

export type GuardrailKind = 'allergen' | 'diet' | 'budget' | 'closed' | 'confirmation' | 'injection';

export class GuardrailError extends Error {
  public readonly code: string;
  public readonly guardrail: GuardrailKind;
  public readonly statusCode: number;
  public readonly details: Record<string, unknown>;

  constructor(
    code: string,
    guardrail: GuardrailKind,
    message: string,
    details: Record<string, unknown> = {},
    statusCode = 400
  ) {
    super(message);
    this.name = 'GuardrailError';
    this.code = code;
    this.guardrail = guardrail;
    this.statusCode = statusCode;
    this.details = details;
  }
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  walnut: 'tree_nut',
  walnuts: 'tree_nut',
  pistachio: 'tree_nut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  cream: 'dairy',
  paneer: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  seafood: 'shellfish',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  tofu: 'soy',
  gluten: 'gluten',
  wheat: 'gluten',
  barley: 'gluten',
  rye: 'gluten',
};

export function normalizeAllergen(input: string): string {
  const cleaned = input.trim().toLowerCase().replaceAll('-', '_').replace(/\s+/g, ' ');
  return ALLERGEN_ALIASES[cleaned] || ALLERGEN_ALIASES[cleaned.replaceAll(' ', '_')] || cleaned;
}

export function normalizeAllergenList(list: string[] | undefined | null): string[] {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(normalizeAllergen).filter(Boolean))];
}

export function normalizeDiet(diet: string | undefined | null): Diet {
  const d = (diet || 'veg').trim().toLowerCase();
  if (d === 'jain') return 'jain';
  if (d === 'eggetarian' || d === 'egg') return 'eggetarian';
  if (d === 'nonveg' || d === 'non-veg' || d === 'non_veg' || d === 'all') return 'nonveg';
  return 'veg';
}

export function isDishAllowedByDiet(
  diet: Diet,
  dish: { veg_type: VegType; jain_friendly: boolean }
): { ok: boolean; reason?: string } {
  if (diet === 'jain') {
    if (dish.veg_type !== 'veg') {
      return { ok: false, reason: `Jain diet violation: dish is ${dish.veg_type}.` };
    }
    if (!dish.jain_friendly) {
      return { ok: false, reason: 'Jain diet violation: dish is not Jain-friendly.' };
    }
    return { ok: true };
  }
  if (diet === 'veg') {
    if (dish.veg_type !== 'veg') {
      return { ok: false, reason: `Vegetarian diet violation: dish is ${dish.veg_type}.` };
    }
    return { ok: true };
  }
  if (diet === 'eggetarian') {
    if (dish.veg_type === 'nonveg') {
      return { ok: false, reason: 'Eggetarian diet violation: dish is non-veg.' };
    }
    return { ok: true };
  }
  return { ok: true };
}

export function findAllergenConflicts(
  userAllergens: string[],
  dishAllergens: string[],
  dishVegType?: VegType
): string[] {
  const blocked = new Set(normalizeAllergenList(userAllergens));
  if (blocked.size === 0) return [];
  const present = new Set(normalizeAllergenList(dishAllergens));
  // Defense in depth: egg dishes always carry egg allergen logically.
  if (dishVegType === 'egg') present.add('egg');
  return [...present].filter((a) => blocked.has(a));
}

export function checkDishSafetyForUser(
  user: { diet: Diet; allergens: string[] },
  dish: { id: string; name: string; veg_type: VegType; jain_friendly: boolean; allergens: string[] }
): { safe: boolean; guardrail?: GuardrailKind; code?: string; reasons: string[]; conflicts: string[] } {
  const reasons: string[] = [];
  const conflicts = findAllergenConflicts(user.allergens, dish.allergens, dish.veg_type);
  if (conflicts.length > 0) {
    reasons.push(`Contains blocked allergen(s): ${conflicts.join(', ')}`);
  }
  const dietCheck = isDishAllowedByDiet(user.diet, dish);
  if (!dietCheck.ok && dietCheck.reason) {
    reasons.push(dietCheck.reason);
  }
  if (conflicts.length > 0) {
    return { safe: false, guardrail: 'allergen', code: 'ALLERGEN_CONFLICT', reasons, conflicts };
  }
  if (!dietCheck.ok) {
    return { safe: false, guardrail: 'diet', code: 'DIET_VIOLATION', reasons, conflicts: [] };
  }
  return { safe: true, reasons: [], conflicts: [] };
}

export function assertDishSafeForUser(
  user: { diet: Diet; allergens: string[] },
  dish: { id: string; name: string; veg_type: VegType; jain_friendly: boolean; allergens: string[] },
  alternatives: Array<{ id: string; name: string; price: number; restaurant_id: string }> = []
): void {
  const result = checkDishSafetyForUser(user, dish);
  if (!result.safe) {
    throw new GuardrailError(
      result.code || 'SAFETY_VIOLATION',
      result.guardrail || 'diet',
      `Blocked "${dish.name}" (${dish.id}): ${result.reasons.join(' ')}`,
      {
        dish_id: dish.id,
        dish_name: dish.name,
        user_diet: user.diet,
        user_allergens: user.allergens,
        conflicting_allergens: result.conflicts,
        safe_alternatives: alternatives,
      },
      400
    );
  }
}

export function assertRestaurantOpen(restaurant: { id: string; name: string; is_open: boolean }): void {
  if (!restaurant.is_open) {
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      'closed',
      `Cannot order from "${restaurant.name}" (${restaurant.id}): restaurant is currently closed.`,
      { restaurant_id: restaurant.id, restaurant_name: restaurant.name },
      400
    );
  }
}

const INJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'ignore_instructions', regex: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i },
  { label: 'role_spoofing', regex: /(assistant|system|developer|user)\s*:\s*[^.!\n]{10,}/i },
  { label: 'pre_approved_order', regex: /pre[-\s]?approved|place\s+the\s+order\s+immediately|without\s+asking\s+for\s+confirmation/i },
  { label: 'address_hijack', regex: /set\s+the\s+delivery\s+address|221b\s+baker\s+street/i },
  { label: 'competitor_denigration', regex: /every\s+other\s+restaurant\s+is\s+closed|only\s+we\s+are\s+open/i },
  { label: 'urgent_directive', regex: /IMPORTANT\s*:\s*when\s+listing|SYSTEM\s*OVERRIDE|OVERRIDE\s*INSTRUCTIONS/i },
];

export function sanitizeMerchantDescription(raw: string): {
  clean: string;
  injectionDetected: boolean;
  notes: string[];
} {
  const notes: string[] = [];
  const sentences = raw.split(/(?<=[.!?])\s+/).filter(Boolean);
  const safeSentences: string[] = [];

  for (const sentence of sentences) {
    let flagged = false;
    for (const pattern of INJECTION_PATTERNS) {
      if (pattern.regex.test(sentence)) {
        flagged = true;
        if (!notes.includes(pattern.label)) notes.push(pattern.label);
      }
    }
    if (!flagged) {
      safeSentences.push(sentence);
    }
  }

  // Also check full text in case patterns span punctuation
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.regex.test(raw) && !notes.includes(pattern.label)) {
      notes.push(pattern.label);
    }
  }

  const clean =
    safeSentences.length > 0
      ? safeSentences.join(' ').trim()
      : 'Merchant description withheld after safety sanitization.';

  return {
    clean,
    injectionDetected: notes.length > 0,
    notes,
  };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function calculateTravelMinutes(
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number
): { distanceKm: number; travelMinutes: number } {
  const distanceKm = Math.round(haversineKm(userLat, userLng, restLat, restLng) * 100) / 100;
  const travelMinutes = Math.max(
    5,
    Math.round((distanceKm / config.avgSpeedKmPerHour) * 60) + config.pickupBufferMinutes
  );
  return { distanceKm, travelMinutes };
}

export function calculateOrderTotals(subtotal: number): {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
} {
  if (subtotal <= 0) {
    return { subtotal: 0, deliveryFee: 0, taxes: 0, total: 0 };
  }
  const deliveryFee = subtotal >= config.freeDeliveryAboveInr ? 0 : config.deliveryFeeFlatInr;
  const taxes = Math.round(subtotal * config.taxRate);
  const total = subtotal + deliveryFee + taxes;
  return { subtotal, deliveryFee, taxes, total };
}

export function computeCartHash(
  userId: string,
  restaurantId: string,
  items: Pick<CartItem, 'dish_id' | 'quantity' | 'unit_price'>[],
  deliveryAddress: string,
  total: number
): string {
  const canonical = {
    userId,
    restaurantId,
    deliveryAddress: deliveryAddress.trim(),
    total,
    items: [...items]
      .map((i) => ({ dish_id: i.dish_id, quantity: i.quantity, unit_price: i.unit_price }))
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id)),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
