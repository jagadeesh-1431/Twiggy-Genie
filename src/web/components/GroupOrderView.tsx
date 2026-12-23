import React, { useEffect, useState } from 'react';
import { Users, ShieldCheck, Plus, ArrowLeft, Copy, Check, ShoppingBag } from 'lucide-react';
import type { CartSummary, Dish, GroupOrder } from '../../shared/types.js';
import { api } from '../api.js';

export function GroupOrderView({
  code,
  isHostLoggedIn,
  onExit,
  onImported,
}: {
  code: string;
  isHostLoggedIn: boolean;
  onExit: () => void;
  onImported: (cart: CartSummary) => void;
}) {
  const [group, setGroup] = useState<GroupOrder | null>(null);
  const [menu, setMenu] = useState<Dish[]>([]);
  const [name, setName] = useState('Friend');
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    try {
      const res = await api.getGroupOrder(code);
      setGroup(res.group);
      setMenu(res.menu);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Group order not found');
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [code]);

  const handleAdd = async (dishId: string) => {
    setErr(null);
    try {
      const res = await api.addGroupItem(code, name || 'Friend', dishId, 1);
      setGroup(res.group);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Item blocked by group safety policy');
    }
  };

  const handleImport = async () => {
    setErr(null);
    try {
      const res = await api.importGroupOrder(code);
      onImported(res.cart);
      onExit();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Only the host can import this group order');
    }
  };

  const copyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] p-4 md:p-8">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-600 hover:text-stone-900"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Twiggy Genie
          </button>
          <button
            type="button"
            onClick={copyLink}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-stone-200 text-xs font-semibold hover:bg-stone-50"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Link Copied' : 'Copy Share Link'}
          </button>
        </div>

        {group ? (
          <>
            <div className="bg-white rounded-3xl border border-stone-200 p-5 flex items-start justify-between flex-wrap gap-4 shadow-sm">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-700 bg-orange-50 px-2.5 py-1 rounded-full mb-2">
                  <Users className="w-3.5 h-3.5" /> Group Order · {group.code}
                </div>
                <h1 className="text-xl font-bold text-stone-900">{group.restaurant_name}</h1>
                <p className="text-xs text-stone-500 mt-0.5">Hosted by {group.host_name} · {group.city}</p>
                <p className="inline-flex items-center gap-1.5 text-xs text-emerald-700 mt-2 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-0.5">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Safety Policy: {group.diet_policy}
                  {group.blocked_allergens.length > 0 ? ` · No ${group.blocked_allergens.join(', ')}` : ''}
                </p>
              </div>
              {isHostLoggedIn && group.items.length > 0 && (
                <button
                  type="button"
                  onClick={handleImport}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-orange-600 text-white text-sm font-semibold hover:bg-orange-700"
                >
                  <ShoppingBag className="w-4 h-4" /> Import to My Cart (₹{group.total})
                </button>
              )}
            </div>

            {err && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
                {err}
              </div>
            )}

            <div className="grid md:grid-cols-3 gap-5">
              <div className="md:col-span-2 space-y-3">
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-stone-600 shrink-0">Your name:</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-sm w-48"
                  />
                </div>
                <div className="space-y-2">
                  {menu.map((d) => (
                    <div
                      key={d.id}
                      className={`bg-white rounded-2xl border p-3.5 flex items-center justify-between gap-3 ${
                        d.safe_for_user ? 'border-stone-200' : 'border-red-100 opacity-75'
                      }`}
                    >
                      <div>
                        <p className="font-medium text-sm text-stone-900">{d.name}</p>
                        <p className="text-xs text-stone-500">
                          ₹{d.price} · {d.veg_type}{d.jain_friendly ? ' · Jain' : ''} · Spice {d.spice_level}/5
                        </p>
                        {!d.safe_for_user && d.safety_reasons && (
                          <p className="text-[11px] text-red-600 mt-0.5">{d.safety_reasons.join(' ')}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAdd(d.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700 shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-stone-200 p-4 h-fit space-y-3">
                <h2 className="font-bold text-sm text-stone-900">Group Basket ({group.items.length})</h2>
                {group.items.length === 0 ? (
                  <p className="text-xs text-stone-500">No items yet — add a dish on the left!</p>
                ) : (
                  <div className="divide-y divide-stone-100 text-xs">
                    {group.items.map((it, i) => (
                      <div key={`${it.dish_id}-${i}`} className="py-2 flex justify-between gap-2">
                        <div>
                          <p className="font-medium text-stone-800">{it.quantity}× {it.dish_name}</p>
                          <p className="text-stone-500">Added by {it.participant_name}</p>
                        </div>
                        <span className="font-mono text-stone-700">₹{it.line_total}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="border-t border-stone-200 pt-2 flex justify-between text-sm font-bold text-stone-900">
                  <span>Subtotal</span>
                  <span className="font-mono">₹{group.total}</span>
                </div>
              </div>
            </div>
          </>
        ) : (
          <p className="text-sm text-stone-500">{err || 'Loading group order...'}</p>
        )}
      </div>
    </div>
  );
}
