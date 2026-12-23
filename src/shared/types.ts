export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export const ORDER_LIFECYCLE: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

export const CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Pune',
  'Chennai',
] as const;

export type City = (typeof CITIES)[number];

export const CITY_COORDS: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, defaultAddress: 'MG Road, Bengaluru' },
  Mumbai: { lat: 19.076, lng: 72.8777, defaultAddress: 'Bandra West, Mumbai' },
  Delhi: { lat: 28.6139, lng: 77.209, defaultAddress: 'Connaught Place, New Delhi' },
  Hyderabad: { lat: 17.385, lng: 78.4867, defaultAddress: 'Banjara Hills, Hyderabad' },
  Pune: { lat: 18.5204, lng: 73.8567, defaultAddress: 'Koregaon Park, Pune' },
  Chennai: { lat: 13.0827, lng: 80.2707, defaultAddress: 'T. Nagar, Chennai' },
};

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
  is_eval: boolean;
  created_at: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  data_trust: 'untrusted_merchant_data';
  injection_detected: boolean;
  distance_km?: number;
  travel_minutes?: number;
  eta_minutes?: number;
  avg_price?: number;
  min_price?: number;
  matching_dish_count?: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  restaurant_name?: string;
  restaurant_is_open?: boolean;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes?: number;
  safe_for_user?: boolean;
  safety_reasons?: string[];
}

export interface CartItem {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface CartSummary {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number | null;
  budget: number;
  within_budget: boolean;
  requires_high_value_confirmation: boolean;
  high_value_threshold: number;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  cart: CartSummary;
  delivery_address: string;
  requires_high_value_confirmation: boolean;
  high_value_threshold: number;
  warnings: string[];
  next_step: string;
}

export interface OrderItem {
  dish_id: string;
  dish_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  at: string;
  note: string;
}

export interface Order {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  items: OrderItem[];
  history: OrderStatusEvent[];
  created_at: string;
  updated_at: string;
}

export interface ToolCallTrace {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result_summary: string;
  is_error: boolean;
  duration_ms: number;
  guardrail?: 'allergen' | 'diet' | 'budget' | 'closed' | 'confirmation' | 'injection' | null;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  tool_calls?: ToolCallTrace[];
  preview?: OrderPreview | null;
  order?: Order | null;
  meta?: {
    provider?: string;
    high_value_prompt?: boolean;
    clarifying?: boolean;
  };
}

export interface GroupOrderParticipantItem {
  participant_name: string;
  dish_id: string;
  dish_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  added_at: string;
}

export interface GroupOrder {
  code: string;
  host_user_id: string;
  host_name: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  diet_policy: Diet;
  blocked_allergens: string[];
  status: 'OPEN' | 'LOCKED' | 'PLACED';
  items: GroupOrderParticipantItem[];
  total: number;
  created_at: string;
}
