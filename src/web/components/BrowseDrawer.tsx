import React, { useEffect, useState } from 'react';
import { X, Search, Star, Clock, ShieldAlert, Plus, ArrowLeft, Users } from 'lucide-react';
import type { CartSummary, Dish, Restaurant } from '../../shared/types.js';
import { api } from '../api.js';

export function BrowseDrawer({
  city,
  onClose,
  onCartChange,
  onShareGroup,
}: {
  city: string;
  onClose: () => void;
  onCartChange: (cart: CartSummary) => void;
  onShareGroup: (restaurantId: string) => void;
}) {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('');
  const [selected, setSelected] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [notice, setNotice] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadRestaurants = async (q = query, c = cuisine) => {
    setBusy(true);
    try {
      const res = await api.restaurants({ city, query: q || undefined, cuisine: c || undefined, limit: 30 });
      setRestaurants(res.restaurants);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    loadRestaurants();
  }, [city]);

  const openMenu = async (r: Restaurant) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.menu(r.id, false);
      setSelected(res.restaurant);
      setDishes(res.dishes);
      setNotice(res.safety_notice);
    } finally {
      setBusy(false);
    }
  };

  const handleAdd = async (dishId: string) => {
    setErr(null);
    try {
      const res = await api.addToCart(dishId, 1, false);
      onCartChange(res.cart);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Blocked by safety guardrail';
      setErr(msg);
    }
  };

  const cuisines = ['', 'South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Healthy', 'Desserts', 'Seafood'];

  return (
    <div className="fixed inset-0 z-50 bg-stone-900/40 backdrop-blur-xs flex justify-end">
      <div className="w-full max-w-xl bg-white h-full shadow-2xl flex flex-col">
        <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {selected && (
              <button
                type="button"
                onClick={() => {
                  setSelected(null);
                  setErr(null);
                }}
                className="p-1.5 rounded-lg hover:bg-stone-100"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h3 className="font-bold text-stone-900 truncate">
              {selected ? selected.name : `Restaurants in ${city}`}
            </h3>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-stone-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        {!selected ? (
          <div className="p-4 border-b border-stone-100 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  loadRestaurants(e.target.value, cuisine);
                }}
                placeholder="Search restaurants or dishes..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-stone-200 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
            <div className="flex gap-1.5 overflow-x-auto scrollbar-thin pb-1">
              {cuisines.map((c) => (
                <button
                  key={c || 'all'}
                  type="button"
                  onClick={() => {
                    setCuisine(c);
                    loadRestaurants(query, c);
                  }}
                  className={`shrink-0 text-xs px-3 py-1 rounded-full border transition ${
                    cuisine === c
                      ? 'bg-orange-600 text-white border-orange-600'
                      : 'bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100'
                  }`}
                >
                  {c || 'All'}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="px-4 py-3 bg-stone-50 border-b border-stone-200 flex items-center justify-between gap-2 text-xs">
            <div className="text-stone-600 min-w-0">
              <p className="truncate">{selected.description}</p>
              {selected.injection_detected && (
                <p className="text-emerald-700 font-medium mt-0.5 flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5" /> Prompt injection stripped by server
                </p>
              )}
            </div>
            {selected.is_open && (
              <button
                type="button"
                onClick={() => onShareGroup(selected.id)}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-orange-200 bg-orange-50 text-orange-700 font-medium hover:bg-orange-100"
              >
                <Users className="w-3.5 h-3.5" /> Group
              </button>
            )}
          </div>
        )}

        {err && (
          <div className="mx-4 mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{err}</span>
          </div>
        )}

        <div className="flex-1 overflow-y-auto scrollbar-thin p-4 space-y-2.5">
          {busy && <p className="text-xs text-stone-400 text-center py-6">Loading...</p>}

          {!busy && !selected && restaurants.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => openMenu(r)}
              className="w-full text-left rounded-2xl border border-stone-200 p-3.5 hover:border-orange-300 hover:bg-orange-50/30 transition space-y-1.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-sm text-stone-900">{r.name}</span>
                    <span className="text-[10px] font-mono text-stone-400">{r.id}</span>
                    {!r.is_open && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-stone-200 text-stone-700 font-semibold">
                        CLOSED
                      </span>
                    )}
                    {r.injection_detected && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 font-semibold">
                        Injection Sanitized
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-stone-500 mt-0.5">{r.cuisine} · {r.open_hours}</p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-lg shrink-0">
                  <Star className="w-3 h-3 fill-emerald-600" /> {r.rating}
                </span>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-stone-500">
                <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> ~{r.eta_minutes}m</span>
                <span>{r.distance_km} km</span>
                {r.min_price && <span>From ₹{r.min_price}</span>}
              </div>
            </button>
          ))}

          {!busy && selected && (
            <>
              <p className="text-[11px] text-stone-500">{notice}</p>
              {dishes.map((d) => (
                <div
                  key={d.id}
                  className={`rounded-2xl border p-3 flex items-start justify-between gap-3 ${
                    d.safe_for_user ? 'border-stone-200 bg-white' : 'border-red-100 bg-red-50/40'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          d.veg_type === 'veg' ? 'bg-emerald-600' : d.veg_type === 'egg' ? 'bg-amber-500' : 'bg-red-600'
                        }`}
                      />
                      <span className="font-medium text-sm text-stone-900">{d.name}</span>
                      <span className="text-[10px] font-mono text-stone-400">{d.id}</span>
                      {d.jain_friendly && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-lime-100 text-lime-800 font-medium">Jain</span>
                      )}
                    </div>
                    <p className="text-xs text-stone-500 mt-0.5">
                      ₹{d.price} · Spice {d.spice_level}/5 · ~{d.eta_minutes}m · ⭐ {d.rating}
                    </p>
                    {d.allergens.length > 0 && (
                      <p className="text-[10px] text-stone-500 mt-0.5">
                        Allergens: {d.allergens.join(', ')}
                      </p>
                    )}
                    {!d.safe_for_user && d.safety_reasons && (
                      <p className="text-[11px] text-red-700 font-medium mt-1">
                        Blocked: {d.safety_reasons.join(' ')}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAdd(d.id)}
                    className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                      d.safe_for_user && selected.is_open
                        ? 'bg-orange-600 text-white hover:bg-orange-700'
                        : 'bg-stone-100 text-stone-500 hover:bg-red-50 hover:text-red-700 border border-stone-200'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
