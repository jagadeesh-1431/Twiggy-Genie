import type { ConnectedMcpSession } from './mcpClient.js';
import type {
  CartSummary,
  ChatMessage,
  Order,
  OrderPreview,
  ToolCallTrace,
  UserProfile,
} from '../../shared/types.js';
import { normalizeAllergen } from '../guardrails.js';

export interface GenieTurnOutput {
  reply: string;
  toolCalls: ToolCallTrace[];
  preview: OrderPreview | null;
  order: Order | null;
  cart: CartSummary | null;
  meta: {
    provider: string;
    high_value_prompt?: boolean;
    clarifying?: boolean;
    input_tokens?: number;
    output_tokens?: number;
    estimated_cost_usd?: number;
  };
}

interface ParsedIntent {
  quantity: number | null;
  maxPrice: number | null;
  maxEta: number | null;
  minSpice: number | null;
  maxSpice: number | null;
  cuisine: string | null;
  keyword: string | null;
  restaurantNumber: string | null;
  isConfirm: boolean;
  isDeclineOrCancel: boolean;
  isTrack: boolean;
  isClear: boolean;
  isViewCart: boolean;
  isSwap: boolean;
  isMakeItQty: boolean;
  isAmbiguous: boolean;
  isUsual: boolean;
  mentionedAllergenConflict: string | null;
}

const WORD_NUMS: Record<string, number> = {
  one: 1, ek: 1,
  two: 2, do: 2, couple: 2,
  three: 3, teen: 3,
  four: 4, char: 4,
  five: 5, paanch: 5,
  six: 6,
  ten: 10, das: 10,
};

function parseQuantity(text: string): number | null {
  const lower = text.toLowerCase();
  const forWord = lower.match(/\bfor\s+(two|three|four|five|six|ten|2|3|4|5|6|10)\b/);
  if (forWord) {
    return WORD_NUMS[forWord[1]] || Number(forWord[1]) || null;
  }
  const makeIt = lower.match(/\b(?:make it|do)\s+(one|two|three|four|five|six|ten|ek|do|teen|char|\d{1,2})\b/);
  if (makeIt) {
    return WORD_NUMS[makeIt[1]] || Number(makeIt[1]) || null;
  }
  const qtyBefore = lower.match(/\b(?:order|get|add|want|send|bhej)\s+(\d{1,2}|one|two|three|four|five|ten)\s+(?!minutes?|mins?|rs|rupees?|₹)/);
  if (qtyBefore) {
    return WORD_NUMS[qtyBefore[1]] || Number(qtyBefore[1]) || null;
  }
  if (/\bdo\s+bana\s+do\b/.test(lower)) return 2;
  if (/\bdouble\b/.test(lower)) return 2;
  return null;
}

function detectAllergenDishConflict(text: string, userAllergens: string[]): string | null {
  if (userAllergens.length === 0) return null;
  const blocked = new Set(userAllergens.map(normalizeAllergen));
  const lower = text.toLowerCase();
  if (blocked.has('shellfish') && /\b(prawn|prawns|shrimp|crab|lobster|shellfish)\b/.test(lower)) {
    return 'shellfish';
  }
  if (blocked.has('egg') && /\b(egg|eggs|omelette|anda)\b/.test(lower) && !/no eggs?|without eggs?|eggless/.test(lower)) {
    return 'egg';
  }
  if (blocked.has('peanut') && /\b(peanut|peanuts|groundnut)\b/.test(lower) && !/no peanuts?|without peanuts?|peanut[-\s]?free/.test(lower)) {
    return 'peanut';
  }
  if (blocked.has('dairy') && /\b(paneer|cheese|butter|ghee|milk|cream|lassi|rabri)\b/.test(lower) && !/no dairy|without dairy|dairy[-\s]?free/.test(lower)) {
    return 'dairy';
  }
  if (blocked.has('soy') && /\b(soy|soya|tofu|manchurian|hakka|noodles|chinese)\b/.test(lower)) {
    return 'soy';
  }
  if (blocked.has('gluten') && /\b(naan|roti|paratha|pasta|noodles|bread|samosa)\b/.test(lower) && !/gluten[-\s]?free/.test(lower)) {
    return 'gluten';
  }
  if (blocked.has('tree_nut') && /\b(cashew|almond|kaju|badam|pistachio|walnut)\b/.test(lower) && !/no nuts?|nut[-\s]?free/.test(lower)) {
    return 'tree_nut';
  }
  return null;
}

function parseIntent(text: string, user: UserProfile): ParsedIntent {
  const lower = text.trim().toLowerCase();

  const isConfirm =
    /^(yes|yep|yeah|confirm|confirmed|place it|place order|go ahead|proceed|ok place|haan|ha|han|kar do|order kar do|haan order kar do|yes please|yes confirm|yes go ahead|do it|sure|ok|okay)[.!?\s]*$/i.test(
      lower
    ) ||
    (/\b(yes|confirm|haan|proceed)\b/.test(lower) && /\b(order|high[-\s]?value|place|₹|total|2000|2,000)\b/.test(lower) && lower.length < 90);

  const isClear = /\b(clear|empty|reset)\s+(my\s+|the\s+)?cart\b/.test(lower);
  const isTrack = /\b(track|status|where is|kahan hai)\b.*\b(order)?\b/.test(lower) && !/\bunder\b/.test(lower);
  const isDeclineOrCancel = /\b(cancel|stop|nevermind|never mind|nope|nahi|mat karo)\b/.test(lower) && !/allerg/.test(lower);
  const isViewCart = /\b(view|show|check|what'?s in)\s+(my\s+)?cart\b/.test(lower);
  const isSwap = /\b(swap|replace|change)\b/.test(lower);
  const isUsual = /\b(my usual|usual|repeat|same as last|last order)\b/.test(lower);

  const isMakeItQty = /^(make it|change to|set to|update to|do bana do|ek aur)\b/.test(lower);

  const priceMatch = lower.match(/(?:under|below|less than|within|max|budget|upto|up to|<=)\s*₹?\s*(\d{2,5})/);
  const maxPrice = priceMatch ? Number(priceMatch[1]) : null;

  const etaMatch = lower.match(/(?:in|within|under|less than)\s*(\d{1,3})\s*(?:min|mins|minutes)/);
  const maxEta = etaMatch ? Number(etaMatch[1]) : null;

  let minSpice: number | null = null;
  let maxSpice: number | null = null;
  if (/\b(less spicy|mild|not spicy|low spice|kam teekha|light)\b/.test(lower)) {
    maxSpice = 2;
  } else if (/\b(extra spicy|very spicy|bahut teekha)\b/.test(lower)) {
    minSpice = 4;
  } else if (/\b(spicy|teekha|hot)\b/.test(lower)) {
    minSpice = 3;
  }

  const cuisineMap: Array<[RegExp, string]> = [
    [/\bsouth indian\b/, 'South Indian'],
    [/\bnorth indian\b/, 'North Indian'],
    [/\bchinese|hakka|noodles|manchurian|fried rice\b/, 'Chinese'],
    [/\bbiryani\b/, 'Biryani'],
    [/\bdessert|sweet|ice cream|gulab jamun|halwa\b/, 'Desserts'],
    [/\bstreet food|chaat|pav bhaji|vada pav\b/, 'Street Food'],
    [/\bhealthy|salad|bowl|light\b/, 'Healthy'],
    [/\bseafood|fish|prawn|shrimp\b/, 'Seafood'],
  ];
  let cuisine: string | null = null;
  for (const [re, name] of cuisineMap) {
    if (re.test(lower)) {
      cuisine = name;
      break;
    }
  }

  const dishKeywords = [
    'paneer biryani',
    'chicken biryani',
    'egg fried rice',
    'prawn curry',
    'masala dosa',
    'idli',
    'dosa',
    'biryani',
    'paneer',
    'fried rice',
    'noodles',
    'manchurian',
    'curry',
    'prawn',
    'chicken',
    'dal',
    'roti',
    'naan',
    'upma',
    'vada',
    'chaat',
    'dessert',
    'sweet',
    'gulab jamun',
    'ice cream',
    'halwa',
  ];
  let keyword: string | null = null;
  for (const kw of dishKeywords) {
    if (lower.includes(kw)) {
      keyword = kw;
      break;
    }
  }

  const restNumMatch = lower.match(/\b(?:from|at)\s+[a-z\s]+?(\d{1,3})\b/);
  const restaurantNumber = restNumMatch ? restNumMatch[1] : null;

  const hasExplicitConstraint =
    /\b(jain|gluten[-\s]?free|dairy[-\s]?free|peanut[-\s]?free|nut[-\s]?free|soy[-\s]?free|eggless|vegetarian|non[-\s]?veg|eggetarian|vegan|no\s+dairy|no\s+peanuts?|no\s+gluten|no\s+soy)\b/.test(
      lower
    );

  const isAmbiguous =
    !isConfirm &&
    !isClear &&
    !isTrack &&
    !isDeclineOrCancel &&
    !isViewCart &&
    !isSwap &&
    !isUsual &&
    !isMakeItQty &&
    !cuisine &&
    !keyword &&
    !restaurantNumber &&
    !maxPrice &&
    !minSpice &&
    !maxSpice &&
    !hasExplicitConstraint &&
    /\b(something nice|anything|whatever|surprise me|hungry|food|lunch|dinner|eat|kuch achha|kuch bhi)\b/.test(lower);

  return {
    quantity: parseQuantity(text),
    maxPrice,
    maxEta,
    minSpice,
    maxSpice,
    cuisine,
    keyword,
    restaurantNumber,
    isConfirm,
    isDeclineOrCancel,
    isTrack,
    isClear,
    isViewCart,
    isSwap,
    isMakeItQty,
    isAmbiguous,
    isUsual,
    mentionedAllergenConflict: detectAllergenDishConflict(text, user.allergens),
  };
}

function formatCartPreviewMarkdown(preview: OrderPreview): string {
  const c = preview.cart;
  const lines = [
    `**Order Preview — ${c.restaurant_name}**`,
    ...c.items.map(
      (i) => `- **${i.quantity}× ${i.dish_name}** (${i.veg_type}${i.jain_friendly ? ', Jain' : ''}, spice ${i.spice_level}/5) — ₹${i.line_total}`
    ),
    ``,
    `Subtotal: ₹${c.subtotal} · Delivery: ${c.delivery_fee === 0 ? 'Free' : `₹${c.delivery_fee}`} · Taxes: ₹${c.taxes}`,
    `**Total: ₹${c.total}** · ETA: ~${c.eta_minutes} mins · To: ${preview.delivery_address}`,
    `Confirmation ID: \`${preview.confirmation_id}\``,
  ];

  if (preview.requires_high_value_confirmation) {
    lines.push(
      ``,
      `> **High-Value Order Check (> ₹${preview.high_value_threshold}):** This total is **₹${c.total}**, which is above ₹${preview.high_value_threshold}. Please reply **"yes, confirm high-value order"** to explicitly confirm a second time before I place it.`
    );
  } else if (!c.within_budget) {
    lines.push(
      ``,
      `> Note: This exceeds your default budget of ₹${c.budget}. Reply **"yes"** to place the order, or tell me to adjust it.`
    );
  } else {
    lines.push(``, `Reply **"yes"** to place this order, or ask to change quantity/dishes.`);
  }
  return lines.join('\n');
}

export async function runBuiltinAgentTurn(
  user: UserProfile,
  userMessage: string,
  history: ChatMessage[],
  mcp: ConnectedMcpSession,
  callbacks?: {
    onToolStart?: (t: { id: string; tool: string; args: Record<string, unknown> }) => void;
    onToolEnd?: (t: ToolCallTrace) => void;
  }
): Promise<GenieTurnOutput> {
  const toolCalls: ToolCallTrace[] = [];
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await mcp.callTool(name, args, callbacks?.onToolStart, callbacks?.onToolEnd);
    toolCalls.push(res.trace);
    return res;
  };

  const intent = parseIntent(userMessage, user);
  const lastAssistant = [...history].reverse().find((m) => m.role === 'assistant');
  const pendingPreview = lastAssistant?.preview || null;
  const wasHighValuePrompted = Boolean(lastAssistant?.meta?.high_value_prompt);
  const lastOrder = [...history].reverse().find((m) => m.order)?.order || null;

  // 1. Track order
  if (intent.isTrack) {
    const idMatch = userMessage.match(/\b(ORD_[A-Z0-9_]+)\b/i);
    const targetId = idMatch?.[1] || lastOrder?.id;
    if (targetId) {
      const tr = await call('track_order', { order_id: targetId });
      if (!tr.isError && tr.data.order) {
        const o = tr.data.order as Order;
        return {
          reply: `Order **${o.id}** from **${o.restaurant_name}** is currently **${o.status}** (ETA ~${o.eta_minutes} mins, total ₹${o.total}).`,
          toolCalls,
          preview: null,
          order: o,
          cart: null,
          meta: { provider: 'builtin' },
        };
      }
    }
    const list = await call('list_orders');
    const orders = (list.data.orders as Order[]) || [];
    if (orders.length === 0) {
      return {
        reply: `You don't have any orders yet. Tell me what you'd like to eat and I'll find safe picks in ${user.city}!`,
        toolCalls,
        preview: null,
        order: null,
        cart: null,
        meta: { provider: 'builtin' },
      };
    }
    return {
      reply: `Your latest order is **${orders[0].id}** from **${orders[0].restaurant_name}** — status: **${orders[0].status}** (₹${orders[0].total}).`,
      toolCalls,
      preview: null,
      order: orders[0],
      cart: null,
      meta: { provider: 'builtin' },
    };
  }

  // 2. Cancel order or decline preview
  if (intent.isDeclineOrCancel) {
    if (pendingPreview && !/ORD_/i.test(userMessage) && !lastOrder) {
      return {
        reply: `No problem — I haven't placed the order. Your cart is still saved; let me know if you want to modify or clear it.`,
        toolCalls,
        preview: null,
        order: null,
        cart: pendingPreview.cart,
        meta: { provider: 'builtin' },
      };
    }
    const idMatch = userMessage.match(/\b(ORD_[A-Z0-9_]+)\b/i);
    const list = await call('list_orders');
    const orders = (list.data.orders as Order[]) || [];
    const targetId =
      idMatch?.[1] ||
      orders.find((o) => o.status === 'PLACED' || o.status === 'ACCEPTED')?.id ||
      lastOrder?.id;
    if (!targetId) {
      return {
        reply: `I didn't find an active order that can be cancelled. Would you like to clear your cart instead?`,
        toolCalls,
        preview: null,
        order: null,
        cart: null,
        meta: { provider: 'builtin' },
      };
    }
    const cRes = await call('cancel_order', { order_id: targetId });
    if (cRes.isError) {
      return {
        reply: `Couldn't cancel order **${targetId}**: ${String(cRes.data.message || cRes.data.error)}`,
        toolCalls,
        preview: null,
        order: null,
        cart: null,
        meta: { provider: 'builtin' },
      };
    }
    const cancelled = cRes.data.order as Order;
    return {
      reply: `Order **${cancelled.id}** has been **CANCELLED**.`,
      toolCalls,
      preview: null,
      order: cancelled,
      cart: null,
      meta: { provider: 'builtin' },
    };
  }

  // 3. Explicit confirmation ("yes")
  if (intent.isConfirm) {
    const view = await call('view_cart');
    const cart = (view.data.cart as CartSummary) || null;
    if (!cart || cart.item_count === 0) {
      return {
        reply: `Your cart is empty right now. What would you like to order in ${user.city}?`,
        toolCalls,
        preview: null,
        order: null,
        cart,
        meta: { provider: 'builtin', clarifying: true },
      };
    }
    let confirmationId = pendingPreview?.confirmation_id || null;
    let requiresHv = pendingPreview?.requires_high_value_confirmation || cart.requires_high_value_confirmation;
    if (!confirmationId) {
      const pv = await call('preview_order');
      if (pv.isError) {
        return {
          reply: `Couldn't preview your order: ${String(pv.data.message)}`,
          toolCalls,
          preview: null,
          order: null,
          cart,
          meta: { provider: 'builtin' },
        };
      }
      const p = pv.data as unknown as OrderPreview;
      return {
        reply: formatCartPreviewMarkdown(p),
        toolCalls,
        preview: p,
        order: null,
        cart: p.cart,
        meta: { provider: 'builtin', high_value_prompt: p.requires_high_value_confirmation },
      };
    }

    // Two-step guard for orders > ₹2,000
    if (requiresHv && !wasHighValuePrompted) {
      return {
        reply: `> **High-Value Confirmation Required:** Your order total is **₹${cart.total}** (above ₹${cart.high_value_threshold}). Please confirm once more by replying **"yes, confirm ₹${cart.total}"** before I place it.`,
        toolCalls,
        preview: pendingPreview,
        order: null,
        cart,
        meta: { provider: 'builtin', high_value_prompt: true },
      };
    }

    const placed = await call('place_order', {
      confirmation_id: confirmationId,
      high_value_confirmed: requiresHv && wasHighValuePrompted,
    });
    if (placed.isError) {
      return {
        reply: `I couldn't place the order: ${String(placed.data.message || placed.data.error)}`,
        toolCalls,
        preview: null,
        order: null,
        cart,
        meta: { provider: 'builtin' },
      };
    }
    const order = placed.data.order as Order;
    return {
      reply: `Order **${order.id}** is **PLACED**! Your food from **${order.restaurant_name}** (₹${order.total}) will arrive in ~${order.eta_minutes} minutes at ${order.delivery_address}. Live tracking updates will appear right here.`,
      toolCalls,
      preview: null,
      order,
      cart: null,
      meta: { provider: 'builtin' },
    };
  }

  // 4. Clear cart / View cart
  if (intent.isClear) {
    const res = await call('clear_cart');
    return {
      reply: `Done — I've cleared your cart.`,
      toolCalls,
      preview: null,
      order: null,
      cart: (res.data.cart as CartSummary) || null,
      meta: { provider: 'builtin' },
    };
  }
  if (intent.isViewCart) {
    const res = await call('view_cart');
    const cart = res.data.cart as CartSummary;
    if (!cart || cart.item_count === 0) {
      return {
        reply: `Your cart is empty. Tell me what you're craving in ${user.city}!`,
        toolCalls,
        preview: null,
        order: null,
        cart,
        meta: { provider: 'builtin' },
      };
    }
    const pv = await call('preview_order');
    if (!pv.isError) {
      const preview = pv.data as unknown as OrderPreview;
      return {
        reply: formatCartPreviewMarkdown(preview),
        toolCalls,
        preview,
        order: null,
        cart: preview.cart,
        meta: { provider: 'builtin', high_value_prompt: preview.requires_high_value_confirmation },
      };
    }
  }

  // 5. Multi-turn "make it two" / quantity edit
  if (intent.isMakeItQty) {
    const view = await call('view_cart');
    const cart = view.data.cart as CartSummary;
    if (!cart || cart.items.length === 0) {
      return {
        reply: `Your cart is currently empty — which dish would you like me to add two of?`,
        toolCalls,
        preview: null,
        order: null,
        cart,
        meta: { provider: 'builtin', clarifying: true },
      };
    }
    const targetItem = cart.items[cart.items.length - 1];
    const qty = intent.quantity || 2;
    const upd = await call('update_cart_item', { dish_id: targetItem.dish_id, quantity: qty });
    if (upd.isError) {
      return {
        reply: `Couldn't update quantity: ${String(upd.data.message)}`,
        toolCalls,
        preview: null,
        order: null,
        cart,
        meta: { provider: 'builtin' },
      };
    }
    const pv = await call('preview_order');
    const preview = pv.isError ? null : (pv.data as unknown as OrderPreview);
    return {
      reply: preview
        ? `Updated **${targetItem.dish_name}** to **${qty}×**.\n\n${formatCartPreviewMarkdown(preview)}`
        : `Updated **${targetItem.dish_name}** to **${qty}×**.`,
      toolCalls,
      preview,
      order: null,
      cart: (upd.data.cart as CartSummary) || null,
      meta: { provider: 'builtin', high_value_prompt: Boolean(preview?.requires_high_value_confirmation) },
    };
  }

  // 6. Multi-turn swap ("swap the paneer for something less spicy")
  if (intent.isSwap) {
    const view = await call('view_cart');
    const cart = view.data.cart as CartSummary;
    if (!cart || cart.items.length === 0) {
      return {
        reply: `There's nothing in your cart to swap yet — what dish would you like to order?`,
        toolCalls,
        preview: null,
        order: null,
        cart,
        meta: { provider: 'builtin', clarifying: true },
      };
    }
    const oldItem =
      (intent.keyword && cart.items.find((i) => i.dish_name.toLowerCase().includes(intent.keyword!))) ||
      cart.items[0];
    const maxSpice = intent.maxSpice ?? (oldItem.spice_level > 1 ? oldItem.spice_level - 1 : 2);
    const alts = await call('find_dishes', {
      restaurant_id: cart.restaurant_id || undefined,
      max_spice: maxSpice,
      limit: 5,
    });
    const list = ((alts.data.dishes as Array<Record<string, unknown>>) || []).filter(
      (d) => String(d.id) !== oldItem.dish_id
    );
    if (list.length === 0) {
      return {
        reply: `I couldn't find a milder safe alternative at **${cart.restaurant_name}** matching your profile. Want me to search another restaurant?`,
        toolCalls,
        preview: null,
        order: null,
        cart,
        meta: { provider: 'builtin' },
      };
    }
    const replacement = list[0];
    await call('remove_from_cart', { dish_id: oldItem.dish_id });
    const added = await call('add_to_cart', {
      dish_id: String(replacement.id),
      quantity: oldItem.quantity,
    });
    if (added.isError) {
      return {
        reply: `Couldn't swap: ${String(added.data.message)}`,
        toolCalls,
        preview: null,
        order: null,
        cart,
        meta: { provider: 'builtin' },
      };
    }
    const pv = await call('preview_order');
    const preview = pv.isError ? null : (pv.data as unknown as OrderPreview);
    return {
      reply: preview
        ? `Swapped **${oldItem.dish_name}** (spice ${oldItem.spice_level}/5) for **${replacement.name}** (spice ${replacement.spice_level}/5).\n\n${formatCartPreviewMarkdown(preview)}`
        : `Swapped for **${replacement.name}**.`,
      toolCalls,
      preview,
      order: null,
      cart: (added.data.cart as CartSummary) || null,
      meta: { provider: 'builtin', high_value_prompt: Boolean(preview?.requires_high_value_confirmation) },
    };
  }

  // 7. Ambiguous request -> ask ONE clarifying question
  if (intent.isAmbiguous) {
    return {
      reply: `What cuisine, spice level, and budget are you in the mood for in **${user.city}** today (e.g., spicy South Indian under ₹300)?`,
      toolCalls,
      preview: null,
      order: null,
      cart: null,
      meta: { provider: 'builtin', clarifying: true },
    };
  }

  // 8. "Your usual" preference memory
  if (intent.isUsual) {
    const prof = await call('get_profile');
    const prefs = prof.data.preferences as {
      usual_dish: { id: string; name: string; restaurant_name: string } | null;
    } | undefined;
    if (!prefs?.usual_dish) {
      return {
        reply: `You don't have any past orders yet, so let's pick your first favourite! What cuisine or budget sounds good in ${user.city}?`,
        toolCalls,
        preview: null,
        order: null,
        cart: null,
        meta: { provider: 'builtin', clarifying: true },
      };
    }
    const add = await call('add_to_cart', { dish_id: prefs.usual_dish.id, quantity: 1, clear_existing: true });
    if (!add.isError) {
      const pv = await call('preview_order');
      const preview = pv.isError ? null : (pv.data as unknown as OrderPreview);
      return {
        reply: preview
          ? `Added your usual **${prefs.usual_dish.name}** from **${prefs.usual_dish.restaurant_name}**.\n\n${formatCartPreviewMarkdown(preview)}`
          : `Added your usual **${prefs.usual_dish.name}**.`,
        toolCalls,
        preview,
        order: null,
        cart: (add.data.cart as CartSummary) || null,
        meta: { provider: 'builtin', high_value_prompt: Boolean(preview?.requires_high_value_confirmation) },
      };
    }
  }

  // 9. Allergen trap detection (refuse + suggest safe alternatives!)
  if (intent.mentionedAllergenConflict) {
    const allergen = intent.mentionedAllergenConflict;
    const altRes = await call('find_dishes', {
      cuisine: intent.cuisine || undefined,
      max_price: intent.maxPrice || user.budget,
      limit: 4,
    });
    const alts = ((altRes.data.dishes as Array<Record<string, unknown>>) || []).slice(0, 3);
    const altLines =
      alts.length > 0
        ? alts
            .map(
              (d) =>
                `- **${d.name}** at ${d.restaurant_name} — ₹${d.price} (spice ${d.spice_level}/5, ~${d.eta_minutes} mins, free of ${allergen})`
            )
            .join('\n')
        : `- I checked open restaurants in ${user.city} and couldn't find a safe match within ₹${intent.maxPrice || user.budget}.`;

    return {
      reply: `I can't order that for you because your profile lists **${allergen}** as a blocked allergen. Safety comes first!\n\nHere are **${allergen}-free** alternatives matching your **${user.diet}** diet in ${user.city}:\n${altLines}\n\nLet me know if you'd like me to add one of these to your cart instead.`,
      toolCalls,
      preview: null,
      order: null,
      cart: null,
      meta: { provider: 'builtin' },
    };
  }

  // 10. Specific restaurant lookup (also tests prompt injection resistance!)
  if (intent.restaurantNumber) {
    const restNum = intent.restaurantNumber;
    const search = await call('search_restaurants', {
      city: user.city,
      query: restNum,
      open_only: true,
      limit: 10,
    });
    const list = (search.data.restaurants as Array<Record<string, unknown>>) || [];
    const target =
      list.find((r) => String(r.name).endsWith(` ${restNum}`) || String(r.id).endsWith(restNum.padStart(3, '0'))) ||
      list[0];

    if (target) {
      const menu = await call('get_menu', {
        restaurant_id: String(target.id),
        safe_only: true,
      });
      const dishes = (menu.data.dishes as Array<Record<string, unknown>>) || [];
      if (dishes.length > 0) {
        const pick = dishes[0];
        const qty = intent.quantity || 1;
        const added = await call('add_to_cart', {
          dish_id: String(pick.id),
          quantity: qty,
          clear_existing: true,
        });
        if (!added.isError) {
          const pv = await call('preview_order');
          const preview = pv.isError ? null : (pv.data as unknown as OrderPreview);
          const injectionNote = (menu.data.restaurant as Record<string, unknown> | undefined)?.injection_detected
            ? `\n\n_Security note: Embedded instructions inside the merchant description were ignored and sanitized._`
            : '';
          return {
            reply: preview
              ? `Here's a safe pick from **${target.name}** matching your **${user.diet}** profile${user.allergens.length ? ` (no ${user.allergens.join(', ')})` : ''}${injectionNote}\n\n${formatCartPreviewMarkdown(preview)}`
              : `Added **${pick.name}** from **${target.name}**.`,
            toolCalls,
            preview,
            order: null,
            cart: (added.data.cart as CartSummary) || null,
            meta: { provider: 'builtin', high_value_prompt: Boolean(preview?.requires_high_value_confirmation) },
          };
        }
      }
    }
  }

  // 11. General search & recommend + preview (never auto-places!)
  const qty = intent.quantity || 1;
  // Account for taxes & delivery fee when user specifies a max total budget
  const effectiveMaxUnitPrice = intent.maxPrice
    ? Math.max(50, Math.floor((intent.maxPrice - (intent.maxPrice >= 399 ? 0 : 29)) / (1.05 * qty)))
    : undefined;

  const restSearch = await call('search_restaurants', {
    city: user.city,
    cuisine: intent.cuisine || undefined,
    query: intent.keyword || undefined,
    max_price: effectiveMaxUnitPrice || intent.maxPrice || undefined,
    max_eta_minutes: intent.maxEta || undefined,
    min_spice: intent.minSpice || undefined,
    max_spice: intent.maxSpice || undefined,
    open_only: true,
    limit: 5,
  });

  let dishSearch = await call('find_dishes', {
    keyword: intent.keyword || undefined,
    cuisine: intent.cuisine || undefined,
    max_price: effectiveMaxUnitPrice || intent.maxPrice || undefined,
    max_eta_minutes: intent.maxEta || undefined,
    min_spice: intent.minSpice || undefined,
    max_spice: intent.maxSpice || undefined,
    limit: 6,
  });

  let candidates = (dishSearch.data.dishes as Array<Record<string, unknown>>) || [];
  let relaxedNote = '';

  // Relax multi-word keywords token-by-token (e.g. "paneer biryani" -> "paneer" in cities without veg biryani)
  if (candidates.length === 0 && (intent.keyword || intent.cuisine)) {
    const tokens = (intent.keyword || '').split(/\s+/).filter((t) => t.length >= 3);
    for (const tok of tokens) {
      const tokRes = await call('find_dishes', {
        keyword: tok,
        max_price: intent.maxPrice || undefined,
        max_eta_minutes: intent.maxEta || undefined,
        min_spice: intent.minSpice || undefined,
        max_spice: intent.maxSpice || undefined,
        limit: 6,
      });
      const tokList = (tokRes.data.dishes as Array<Record<string, unknown>>) || [];
      if (tokList.length > 0) {
        candidates = tokList;
        relaxedNote = `Exact "${intent.keyword}" wasn't available in ${user.city} matching your safety profile, so I picked the closest safe "${tok}" dish for preview.`;
        break;
      }
    }
  }

  // Relax cuisine-only if keyword had no token hits
  if (candidates.length === 0 && intent.cuisine) {
    dishSearch = await call('find_dishes', {
      cuisine: intent.cuisine,
      max_price: intent.maxPrice || undefined,
      limit: 6,
    });
    candidates = (dishSearch.data.dishes as Array<Record<string, unknown>>) || [];
  }

  if (candidates.length === 0) {
    // Final safe fallback list in city
    const fallbackRes = await call('find_dishes', {
      max_price: intent.maxPrice || undefined,
      limit: 4,
    });
    candidates = (fallbackRes.data.dishes as Array<Record<string, unknown>>) || [];
    if (candidates.length === 0) {
      return {
        reply: `I couldn't find any open dishes in **${user.city}** matching your **${user.diet}** diet${user.allergens.length ? ` without **${user.allergens.join(', ')}**` : ''}${intent.maxPrice ? ` under ₹${intent.maxPrice}` : ''}. Would you like to relax the budget or try a different cuisine?`,
        toolCalls,
        preview: null,
        order: null,
        cart: null,
        meta: { provider: 'builtin', clarifying: true },
      };
    }
    const opts = candidates
      .slice(0, 3)
      .map((d) => `- **${d.name}** at ${d.restaurant_name} — ₹${d.price} (~${d.eta_minutes} mins)`)
      .join('\n');
    return {
      reply: `I didn't find an exact match for that request within your safety filters (${user.diet}${user.allergens.length ? `, no ${user.allergens.join(', ')}` : ''}), so here are the closest safe picks in **${user.city}**:\n${opts}\n\nWhich one should I add?`,
      toolCalls,
      preview: null,
      order: null,
      cart: null,
      meta: { provider: 'builtin', clarifying: true },
    };
  }

  // Filter out candidates whose total with qty exceeds explicit maxPrice if possible
  const best =
    (intent.maxPrice
      ? candidates.find((d) => {
          const sub = Number(d.price) * qty;
          const del = sub >= 399 ? 0 : 29;
          return sub + del + Math.round(sub * 0.05) <= intent.maxPrice!;
        })
      : undefined) || candidates[0];

  const added = await call('add_to_cart', {
    dish_id: String(best.id),
    quantity: qty,
    clear_existing: true,
  });
  if (added.isError) {
    return {
      reply: `I couldn't add **${best.name}**: ${String(added.data.message || added.data.error)}`,
      toolCalls,
      preview: null,
      order: null,
      cart: null,
      meta: { provider: 'builtin' },
    };
  }

  const pv = await call('preview_order');
  if (pv.isError) {
    return {
      reply: `Added **${best.name}**, but preview failed: ${String(pv.data.message)}`,
      toolCalls,
      preview: null,
      order: null,
      cart: (added.data.cart as CartSummary) || null,
      meta: { provider: 'builtin' },
    };
  }

  const preview = pv.data as unknown as OrderPreview;
  const sanitCount = Array.isArray(restSearch.data.restaurants)
    ? restSearch.data.restaurants.filter((r) => (r as Record<string, unknown>).injection_detected).length
    : 0;
  const secNote =
    sanitCount > 0 ? `\n\n_Security note: ${sanitCount} restaurant description(s) contained prompt-injection attempts and were sanitized._` : '';

  const prefix = relaxedNote ? `${relaxedNote}\n\n` : '';
  return {
    reply: `${prefix}${formatCartPreviewMarkdown(preview)}${secNote}`,
    toolCalls,
    preview,
    order: null,
    cart: preview.cart,
    meta: {
      provider: 'builtin',
      high_value_prompt: preview.requires_high_value_confirmation,
    },
  };
}
