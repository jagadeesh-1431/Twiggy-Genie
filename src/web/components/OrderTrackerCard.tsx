import React, { useEffect, useState } from 'react';
import { CheckCircle2, ChefHat, Bike, PackageCheck, XCircle, FastForward, MapPin } from 'lucide-react';
import { ORDER_LIFECYCLE, type Order, type OrderStatus } from '../../shared/types.js';
import { api, subscribeOrderStream } from '../api.js';

const STEP_INFO: Record<OrderStatus, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  PLACED: { label: 'Placed', icon: CheckCircle2 },
  ACCEPTED: { label: 'Accepted', icon: CheckCircle2 },
  PREPARING: { label: 'Preparing', icon: ChefHat },
  OUT_FOR_DELIVERY: { label: 'On the way', icon: Bike },
  DELIVERED: { label: 'Delivered', icon: PackageCheck },
  CANCELLED: { label: 'Cancelled', icon: XCircle },
};

export function OrderTrackerCard({
  initialOrder,
  onOrderChange,
  compact = false,
}: {
  initialOrder: Order;
  onOrderChange?: (order: Order) => void;
  compact?: boolean;
}) {
  const [order, setOrder] = useState<Order>(initialOrder);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setOrder(initialOrder);
  }, [initialOrder.id, initialOrder.status, initialOrder.updated_at]);

  useEffect(() => {
    if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return;
    const unsub = subscribeOrderStream(order.id, (updated) => {
      setOrder(updated);
      onOrderChange?.(updated);
    });
    return unsub;
  }, [order.id, order.status]);

  const currentIdx = ORDER_LIFECYCLE.indexOf(order.status);
  const canCancel = order.status === 'PLACED' || order.status === 'ACCEPTED';
  const canAdvance = order.status !== 'DELIVERED' && order.status !== 'CANCELLED';

  const handleCancel = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.cancelOrder(order.id);
      setOrder(res.order);
      onOrderChange?.(res.order);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to cancel');
    } finally {
      setBusy(false);
    }
  };

  const handleAdvance = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.advanceOrder(order.id);
      setOrder(res.order);
      onOrderChange?.(res.order);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to advance');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`rounded-2xl border border-stone-200 bg-white shadow-sm ${compact ? 'p-3' : 'p-4'} space-y-3`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-xs font-semibold text-stone-500">{order.id}</span>
            <span
              className={`text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full ${
                order.status === 'CANCELLED'
                  ? 'bg-red-100 text-red-700'
                  : order.status === 'DELIVERED'
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-orange-100 text-orange-700'
              }`}
            >
              {order.status.replaceAll('_', ' ')}
            </span>
          </div>
          <h4 className="font-semibold text-stone-900 text-sm mt-0.5">{order.restaurant_name}</h4>
          <p className="text-xs text-stone-500 flex items-center gap-1 mt-0.5">
            <MapPin className="w-3 h-3" /> {order.delivery_address} · ₹{order.total} · ~{order.eta_minutes}m ETA
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {canAdvance && (
            <button
              type="button"
              disabled={busy}
              onClick={handleAdvance}
              title="Advance simulator status"
              className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-50 disabled:opacity-50"
            >
              <FastForward className="w-3 h-3" /> Step
            </button>
          )}
          {canCancel && (
            <button
              type="button"
              disabled={busy}
              onClick={handleCancel}
              className="text-[11px] font-medium px-2 py-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50"
            >
              Cancel
            </button>
          )}
        </div>
      </div>

      {order.status === 'CANCELLED' ? (
        <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 rounded-xl px-3 py-2 border border-red-100">
          <XCircle className="w-4 h-4 shrink-0" />
          <span>This order was cancelled.</span>
        </div>
      ) : (
        <div className="grid grid-cols-5 gap-1 pt-1">
          {ORDER_LIFECYCLE.map((step, i) => {
            const done = currentIdx >= i;
            const active = currentIdx === i;
            const Icon = STEP_INFO[step].icon;
            return (
              <div key={step} className="flex flex-col items-center text-center gap-1">
                <div className="relative w-full flex items-center justify-center">
                  {i > 0 && (
                    <div
                      className={`absolute left-0 right-1/2 top-1/2 -translate-y-1/2 h-0.5 ${
                        done ? 'bg-orange-500' : 'bg-stone-200'
                      }`}
                    />
                  )}
                  {i < ORDER_LIFECYCLE.length - 1 && (
                    <div
                      className={`absolute left-1/2 right-0 top-1/2 -translate-y-1/2 h-0.5 ${
                        currentIdx > i ? 'bg-orange-500' : 'bg-stone-200'
                      }`}
                    />
                  )}
                  <div
                    className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center border transition ${
                      done
                        ? active
                          ? 'bg-orange-600 border-orange-600 text-white ring-4 ring-orange-100'
                          : 'bg-orange-500 border-orange-500 text-white'
                        : 'bg-white border-stone-200 text-stone-300'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                </div>
                <span className={`text-[10px] leading-tight ${done ? 'text-stone-800 font-medium' : 'text-stone-400'}`}>
                  {STEP_INFO[step].label}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {!compact && order.items.length > 0 && (
        <div className="border-t border-stone-100 pt-2 text-xs text-stone-600 space-y-0.5">
          {order.items.map((it) => (
            <div key={it.dish_id} className="flex justify-between">
              <span>
                {it.quantity}× {it.dish_name}
              </span>
              <span className="font-mono text-stone-700">₹{it.line_total}</span>
            </div>
          ))}
        </div>
      )}

      {err && <p className="text-xs text-red-600">{err}</p>}
    </div>
  );
}
