
import type {
  CartSummary,
  ChatMessage,
  Diet,
  Dish,
  GroupOrder,
  Order,
  OrderPreview,
  Restaurant,
  ToolCallTrace,
  UserProfile,
} from '../shared/types.js';

// Backend URL: configured through VITE_API_BASE_URL
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || ''
).replace(/\/$/, '');

const TOKEN_KEY = 'twiggy_token';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;
  guardrail?: string;
  details?: Record<string, unknown>;

  constructor(status: number, message: string, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = data?.error ? String(data.error) : undefined;
    this.guardrail = data?.guardrail ? String(data.guardrail) : undefined;
    this.details = data;
  }
}

async function req<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };

  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
  });

  const text = await res.text();

  let json: Record<string, unknown> = {};

  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = { message: text };
    }
  }

  if (!res.ok) {
    throw new ApiError(
      res.status,
      String(json.message || json.error || `HTTP ${res.status}`),
      json
    );
  }

  return json as T;
}

export const api = {
  health: () =>
    req<{
      status: string;
      llm_provider: string;
      high_value_threshold_inr: number;
    }>('/api/health'),

  signup: (body: {
    email: string;
    password: string;
    name: string;
    city: string;
    address: string;
    diet: Diet;
    allergens: string[];
    budget: number;
  }) =>
    req<{ token: string; user: UserProfile }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  login: (email: string, password: string) =>
    req<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () =>
    req<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  me: () =>
    req<{
      user: UserProfile;
      preferences: {
        total_orders: number;
        favorite_restaurant: {
          id: string;
          name: string;
          count: number;
        } | null;
        usual_dish: {
          id: string;
          name: string;
          restaurant_id: string;
          restaurant_name: string;
          price: number;
          count: number;
        } | null;
      };
      suggestions: {
        time_of_day: string;
        weather_mood: string;
        headline: string;
        suggestions: Array<{
          label: string;
          prompt: string;
        }>;
      };
    }>('/api/auth/me'),

  updateProfile: (
    patch: Partial<
      Pick<
        UserProfile,
        'name' | 'city' | 'address' | 'diet' | 'allergens' | 'budget'
      >
    >
  ) =>
    req<{ user: UserProfile }>('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  restaurants: (
    params: Record<string, string | number | boolean | undefined> = {}
  ) => {
    const sp = new URLSearchParams();

    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') sp.set(k, String(v));
    }

    return req<{
      restaurants: Restaurant[];
      total_matched: number;
    }>(`/api/restaurants?${sp.toString()}`);
  },

  menu: (restaurantId: string, safeOnly = false) =>
    req<{
      restaurant: Restaurant;
      dishes: Dish[];
      filtered_out_count: number;
      safety_notice: string;
    }>(
      `/api/restaurants/${encodeURIComponent(
        restaurantId
      )}/menu?safe_only=${safeOnly}`
    ),

  cart: () => req<{ cart: CartSummary }>('/api/cart'),

  addToCart: (
    dish_id: string,
    quantity = 1,
    clear_existing = false
  ) =>
    req<{ cart: CartSummary }>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({
        dish_id,
        quantity,
        clear_existing,
      }),
    }),

  updateCartItem: (dish_id: string, quantity: number) =>
    req<{ cart: CartSummary }>(
      `/api/cart/items/${encodeURIComponent(dish_id)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ quantity }),
      }
    ),

  removeCartItem: (dish_id: string) =>
    req<{ cart: CartSummary }>(
      `/api/cart/items/${encodeURIComponent(dish_id)}`,
      { method: 'DELETE' }
    ),

  clearCart: () =>
    req<{ cart: CartSummary }>('/api/cart', {
      method: 'DELETE',
    }),

  previewOrder: () =>
    req<OrderPreview>('/api/orders/preview', {
      method: 'POST',
    }),

  placeOrder: (
    confirmation_id: string,
    high_value_confirmed = false
  ) =>
    req<{ order: Order }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        confirmation_id,
        high_value_confirmed,
      }),
    }),

  orders: () => req<{ orders: Order[] }>('/api/orders'),

  cancelOrder: (orderId: string) =>
    req<{ order: Order }>(
      `/api/orders/${encodeURIComponent(orderId)}/cancel`,
      { method: 'POST' }
    ),

  advanceOrder: (orderId: string) =>
    req<{ order: Order }>(
      `/api/orders/${encodeURIComponent(orderId)}/advance`,
      { method: 'POST' }
    ),

  chatHistory: () =>
    req<{ messages: ChatMessage[] }>('/api/chat/history'),

  clearChatHistory: () =>
    req<{ ok: boolean }>('/api/chat/history', {
      method: 'DELETE',
    }),

  createGroupOrder: (restaurant_id: string) =>
    req<{ group: GroupOrder; share_path: string }>('/api/group-orders', {
      method: 'POST',
      body: JSON.stringify({ restaurant_id }),
    }),

  getGroupOrder: (code: string) =>
    req<{ group: GroupOrder; menu: Dish[] }>(
      `/api/group-orders/${encodeURIComponent(code)}`
    ),

  addGroupItem: (
    code: string,
    participant_name: string,
    dish_id: string,
    quantity = 1
  ) =>
    req<{ group: GroupOrder }>(
      `/api/group-orders/${encodeURIComponent(code)}/items`,
      {
        method: 'POST',
        body: JSON.stringify({
          participant_name,
          dish_id,
          quantity,
        }),
      }
    ),

  importGroupOrder: (code: string) =>
    req<{ cart: CartSummary }>(
      `/api/group-orders/${encodeURIComponent(code)}/import`,
      { method: 'POST' }
    ),
};

export async function streamChat(
  message: string,
  handlers: {
    onToolStart?: (t: {
      id: string;
      tool: string;
      args: Record<string, unknown>;
    }) => void;
    onToolEnd?: (t: ToolCallTrace) => void;
    onToken?: (delta: string) => void;
    onCart?: (cart: CartSummary) => void;
    onPreview?: (preview: OrderPreview) => void;
    onOrder?: (order: Order) => void;
    onDone?: (msg: ChatMessage) => void;
    onError?: (err: string) => void;
  }
): Promise<void> {
  const token = getStoredToken();

  const res = await fetch(`${API_BASE_URL}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message }),
  });

  if (!res.ok || !res.body) {
    handlers.onError?.(`Chat request failed (HTTP ${res.status})`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const part of parts) {
      const lines = part.split('\n');
      let event = 'message';
      let dataStr = '';

      for (const line of lines) {
        if (line.startsWith('event:')) {
          event = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataStr += line.slice(5).trim();
        }
      }

      if (!dataStr) continue;

      try {
        const data = JSON.parse(dataStr);

        if (event === 'tool_start') handlers.onToolStart?.(data);
        else if (event === 'tool_end') handlers.onToolEnd?.(data);
        else if (event === 'token') handlers.onToken?.(data.delta || '');
        else if (event === 'cart') handlers.onCart?.(data.cart);
        else if (event === 'preview') handlers.onPreview?.(data.preview);
        else if (event === 'order') handlers.onOrder?.(data.order);
        else if (event === 'done') handlers.onDone?.(data.message);
        else if (event === 'error') {
          handlers.onError?.(data.message || 'Unknown error');
        }
      } catch {
        // ignore malformed chunk
      }
    }
  }
}

export function subscribeOrderStream(
  orderId: string,
  onUpdate: (order: Order) => void
): () => void {
  const token = getStoredToken();

  const es = new EventSource(
    `${API_BASE_URL}/api/orders/${encodeURIComponent(
      orderId
    )}/stream?token=${encodeURIComponent(token || '')}`
  );

  es.addEventListener('order', (evt) => {
    try {
      const order = JSON.parse(
        (evt as MessageEvent).data
      ) as Order;
      onUpdate(order);
    } catch {
      // ignore
    }
  });

  es.onerror = () => {
    // browser auto-reconnects or closes cleanly on DELIVERED
  };

  return () => es.close();
}
