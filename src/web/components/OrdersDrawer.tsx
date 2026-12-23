import React, { useEffect, useState } from 'react';
import { X, Receipt } from 'lucide-react';
import type { Order } from '../../shared/types.js';
import { api } from '../api.js';
import { OrderTrackerCard } from './OrderTrackerCard';

export function OrdersDrawer({ onClose }: { onClose: () => void }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .orders()
      .then((res) => setOrders(res.orders))
      .finally(() => setLoading(false));
  }, []);

  const handleUpdate = (updated: Order) => {
    setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
  };

  return (
    <div className="fixed inset-0 z-50 bg-stone-900/40 backdrop-blur-xs flex justify-end">
      <div className="w-full max-w-lg bg-[#FAF8F5] h-full shadow-2xl flex flex-col">
        <div className="px-5 py-4 bg-white border-b border-stone-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-orange-600" />
            <h3 className="font-bold text-stone-900">Your Orders</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-stone-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto scrollbar-thin p-4 space-y-3">
          {loading ? (
            <p className="text-xs text-stone-500 text-center py-8">Loading orders...</p>
          ) : orders.length === 0 ? (
            <div className="text-center py-14 text-stone-500 text-sm">
              No orders yet. Ask Genie to order your first meal!
            </div>
          ) : (
            orders.map((order) => (
              <OrderTrackerCard key={order.id} initialOrder={order} onOrderChange={handleUpdate} />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
