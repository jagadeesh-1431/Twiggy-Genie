import React, { useState } from 'react';
import {
  ShoppingBag,
  Trash2,
  Plus,
  Minus,
  ShieldCheck,
  AlertTriangle,
  Clock,
  CheckCircle2,
  Users,
} from 'lucide-react';
import type { CartSummary, Order, OrderPreview, UserProfile } from '../../shared/types.js';
import { api } from '../api.js';

export function CartPanel({
  user,
  cart,
  preview,
  onCartChange,
  onPreviewChange,
  onOrderPlaced,
  onShareGroup,
}: {
  user: UserProfile;
  cart: CartSummary | null;
  preview: OrderPreview | null;
  onCartChange: (cart: CartSummary) => void;
  onPreviewChange: (p: OrderPreview | null) => void;
  onOrderPlaced: (o: Order) => void;
  onShareGroup: (restaurantId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [hvAcknowledged, setHvAcknowledged] = useState(false);

  const handleQty = async (dishId: string, qty: number) => {
    setBusy(true);
    setErr(null);
    setHvAcknowledged(false);
    try {
      const res = await api.updateCartItem(dishId, qty);
      onCartChange(res.cart);
      onPreviewChange(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to update item');
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    setBusy(true);
    setErr(null);
    setHvAcknowledged(false);
    try {
      const res = await api.clearCart();
      onCartChange(res.cart);
      onPreviewChange(null);
    } finally {
      setBusy(false);
    }
  };

  const handlePreview = async () => {
    setBusy(true);
    setErr(null);
    setHvAcknowledged(false);
    try {
      const pv = await api.previewOrder();
      onPreviewChange(pv);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to preview order');
    } finally {
      setBusy(false);
    }
  };

  const handlePlace = async () => {
    if (!preview) return;
    if (preview.requires_high_value_confirmation && !hvAcknowledged) {
      setHvAcknowledged(true);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await api.placeOrder(preview.confirmation_id, hvAcknowledged);
      onOrderPlaced(res.order);
      onPreviewChange(null);
      setHvAcknowledged(false);
      const empty = await api.cart();
      onCartChange(empty.cart);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to place order');
    } finally {
      setBusy(false);
    }
  };

  const budgetPct = cart ? Math.min(100, Math.round((cart.total / Math.max(1, cart.budget)) * 100)) : 0;

  return (
    <aside className="flex flex-col h-full bg-white border-l border-stone-200">
      <div className="px-4 py-3.5 border-b border-stone-200 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ShoppingBag className="w-4 h-4 text-orange-600" />
          <h2 className="font-semibold text-stone-900 text-sm">Live Cart</h2>
          {cart && cart.item_count > 0 && (
            <span className="bg-orange-600 text-white text-[11px] font-bold px-1.5 py-0.5 rounded-full">
              {cart.item_count}
            </span>
          )}
        </div>
        {cart && cart.item_count > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={handleClear}
            className="text-xs text-stone-400 hover:text-red-600 flex items-center gap-1 transition"
          >
            <Trash2 className="w-3.5 h-3.5" /> Clear
          </button>
        )}
      </div>

      {/* Active Safety Guardrail Strip */}
      <div className="px-4 py-2 bg-emerald-50/70 border-b border-emerald-100 flex items-center gap-1.5 text-[11px] text-emerald-800">
        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">
          Diet: <strong className="capitalize">{user.diet}</strong>
          {user.allergens.length > 0 ? ` · No ${user.allergens.join(', ')}` : ' · No allergen blocks'}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-thin p-4 space-y-4">
        {!cart || cart.items.length === 0 ? (
          <div className="text-center py-12 px-4 space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center mx-auto">
              <ShoppingBag className="w-6 h-6" />
            </div>
            <p className="font-medium text-stone-700 text-sm">Your cart is empty</p>
            <p className="text-xs text-stone-500">
              Ask Genie to find something tasty, or browse restaurants to add safe dishes.
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-stone-900 text-sm">{cart.restaurant_name}</p>
                <p className="text-xs text-stone-500 flex items-center gap-1 mt-0.5">
                  <Clock className="w-3 h-3" /> Est. delivery ~{cart.eta_minutes} mins
                </p>
              </div>
              {cart.restaurant_id && (
                <button
                  type="button"
                  onClick={() => onShareGroup(cart.restaurant_id!)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-lg border border-orange-200 text-orange-700 bg-orange-50 hover:bg-orange-100"
                >
                  <Users className="w-3 h-3" /> Group Link
                </button>
              )}
            </div>

            <div className="divide-y divide-stone-100">
              {cart.items.map((item) => (
                <div key={item.dish_id} className="py-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          item.veg_type === 'veg'
                            ? 'bg-emerald-600'
                            : item.veg_type === 'egg'
                              ? 'bg-amber-500'
                              : 'bg-red-600'
                        }`}
                      />
                      <p className="text-sm font-medium text-stone-800 truncate">{item.dish_name}</p>
                    </div>
                    <p className="text-[11px] text-stone-500 mt-0.5">
                      ₹{item.unit_price} each · Spice {item.spice_level}/5
                      {item.jain_friendly ? ' · Jain' : ''}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <div className="inline-flex items-center border border-stone-200 rounded-lg overflow-hidden">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleQty(item.dish_id, item.quantity - 1)}
                        className="px-1.5 py-1 hover:bg-stone-100 text-stone-600"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="px-2 text-xs font-semibold text-stone-800">{item.quantity}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleQty(item.dish_id, item.quantity + 1)}
                        className="px-1.5 py-1 hover:bg-stone-100 text-stone-600"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <span className="text-xs font-mono font-medium text-stone-800">₹{item.line_total}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Budget bar */}
            <div className="rounded-xl bg-stone-50 border border-stone-200 p-3 space-y-1.5">
              <div className="flex justify-between text-[11px] text-stone-600">
                <span>Profile budget</span>
                <span className={cart.within_budget ? 'text-emerald-700 font-medium' : 'text-amber-700 font-semibold'}>
                  ₹{cart.total} / ₹{cart.budget}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-stone-200 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    cart.requires_high_value_confirmation
                      ? 'bg-red-500'
                      : cart.within_budget
                        ? 'bg-emerald-500'
                        : 'bg-amber-500'
                  }`}
                  style={{ width: `${budgetPct}%` }}
                />
              </div>
            </div>

            {cart.requires_high_value_confirmation && (
              <div className="rounded-xl border border-orange-200 bg-orange-50 p-3 flex items-start gap-2 text-xs text-orange-900">
                <AlertTriangle className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">High-value order (&gt; ₹{cart.high_value_threshold})</p>
                  <p className="text-orange-800 mt-0.5">
                    Requires an explicit second confirmation before placing.
                  </p>
                </div>
              </div>
            )}

            {/* Totals */}
            <div className="space-y-1.5 text-xs text-stone-600 border-t border-stone-200 pt-3">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-mono">₹{cart.subtotal}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery fee</span>
                <span className="font-mono">{cart.delivery_fee === 0 ? 'FREE' : `₹${cart.delivery_fee}`}</span>
              </div>
              <div className="flex justify-between">
                <span>Taxes (5%)</span>
                <span className="font-mono">₹{cart.taxes}</span>
              </div>
              <div className="flex justify-between text-sm font-bold text-stone-900 pt-1.5 border-t border-stone-100">
                <span>To Pay</span>
                <span className="font-mono">₹{cart.total}</span>
              </div>
            </div>

            {preview && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-indigo-900">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Preview Ready
                </div>
                <p className="text-indigo-800 font-mono text-[10px] break-all">
                  ID: {preview.confirmation_id}
                </p>
                <p className="text-indigo-700">Delivering to: {preview.delivery_address}</p>
              </div>
            )}
          </>
        )}

        {err && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
            {err}
          </div>
        )}
      </div>

      {cart && cart.items.length > 0 && (
        <div className="p-4 border-t border-stone-200 bg-stone-50/70 space-y-2">
          {!preview ? (
            <button
              type="button"
              disabled={busy}
              onClick={handlePreview}
              className="w-full py-2.5 rounded-xl bg-stone-900 text-white text-sm font-semibold hover:bg-stone-800 disabled:opacity-50 transition"
            >
              Preview Order · ₹{cart.total}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={handlePlace}
              className={`w-full py-2.5 rounded-xl text-white text-sm font-semibold disabled:opacity-50 transition ${
                preview.requires_high_value_confirmation && !hvAcknowledged
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : 'bg-orange-600 hover:bg-orange-700'
              }`}
            >
              {preview.requires_high_value_confirmation && !hvAcknowledged
                ? `Confirm High-Value ₹${cart.total} (Step 1/2)`
                : `Place Order · ₹${cart.total}`}
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
