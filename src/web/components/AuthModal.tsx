import React, { useState } from 'react';
import { Utensils, Sparkles, ShieldCheck } from 'lucide-react';
import { CITIES, type Diet, type UserProfile } from '../../shared/types.js';
import { api, setStoredToken } from '../api.js';

const ALLERGEN_OPTIONS = ['peanut', 'tree_nut', 'dairy', 'egg', 'shellfish', 'soy', 'gluten'];

export function AuthModal({ onSuccess }: { onSuccess: (user: UserProfile) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('demo@twiggy.in');
  const [password, setPassword] = useState('demo1234');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('Indiranagar, Bengaluru');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : await api.signup({ email, password, name, city, address, diet, allergens, budget });
      setStoredToken(res.token);
      onSuccess(res.user);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDemo = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.login('demo@twiggy.in', 'demo1234');
      setStoredToken(res.token);
      onSuccess(res.user);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Demo login failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border border-stone-200 shadow-xl overflow-hidden">
        <div className="bg-gradient-to-br from-orange-600 to-amber-500 p-6 text-white">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-white/20 flex items-center justify-center backdrop-blur">
              <Utensils className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight">Twiggy Genie</h1>
              <p className="text-xs text-orange-100">Order food from any AI assistant, over MCP</p>
            </div>
          </div>
          <div className="mt-4 flex gap-3 text-[11px] text-orange-50">
            <span className="inline-flex items-center gap-1"><ShieldCheck className="w-3.5 h-3.5" /> Code-enforced guardrails</span>
            <span className="inline-flex items-center gap-1"><Sparkles className="w-3.5 h-3.5" /> Live MCP tools</span>
          </div>
        </div>

        <div className="p-6 space-y-4">
          <div className="grid grid-cols-2 bg-stone-100 rounded-xl p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`py-2 rounded-lg transition ${mode === 'login' ? 'bg-white shadow-sm text-stone-900' : 'text-stone-500'}`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => setMode('signup')}
              className={`py-2 rounded-lg transition ${mode === 'signup' ? 'bg-white shadow-sm text-stone-900' : 'text-stone-500'}`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            {mode === 'signup' && (
              <div>
                <label className="text-xs font-medium text-stone-600">Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Priya Mehta"
                  className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
            )}

            <div>
              <label className="text-xs font-medium text-stone-600">Email</label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-stone-600">Password</label>
              <input
                required
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>

            {mode === 'signup' && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-medium text-stone-600">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-stone-200 px-2.5 py-2 text-sm bg-white"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-stone-600">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as Diet)}
                      className="mt-1 w-full rounded-xl border border-stone-200 px-2.5 py-2 text-sm bg-white"
                    >
                      <option value="veg">Veg</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-veg</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="text-xs font-medium text-stone-600">Delivery Address</label>
                    <input
                      required
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-stone-600">Budget (₹)</label>
                    <input
                      type="number"
                      min={100}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-medium text-stone-600">Blocked Allergens</label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {ALLERGEN_OPTIONS.map((a) => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAllergen(a)}
                        className={`text-[11px] px-2.5 py-1 rounded-full border transition ${
                          allergens.includes(a)
                            ? 'bg-red-600 text-white border-red-600'
                            : 'bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100'
                        }`}
                      >
                        {a.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {err && <p className="text-xs text-red-600 bg-red-50 rounded-xl px-3 py-2">{err}</p>}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-orange-600 text-white text-sm font-semibold hover:bg-orange-700 disabled:opacity-50 transition"
            >
              {busy ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Profile & Start Ordering'}
            </button>
          </form>

          {mode === 'login' && (
            <button
              type="button"
              disabled={busy}
              onClick={handleDemo}
              className="w-full py-2 rounded-xl border border-stone-200 text-xs font-medium text-stone-700 hover:bg-stone-50 transition"
            >
              Quick Demo: Aarav Sharma (Veg · No Peanut · Bengaluru)
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
