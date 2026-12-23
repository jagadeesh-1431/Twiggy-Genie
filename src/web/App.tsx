import React, { useEffect, useRef, useState } from 'react';
import {
  Utensils,
  Send,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Store,
  Receipt,
  Settings2,
  LogOut,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  CloudSun,
  ShoppingBag,
} from 'lucide-react';
import type {
  CartSummary,
  ChatMessage,
  Order,
  OrderPreview,
  ToolCallTrace,
  UserProfile,
} from '../shared/types.js';
import { api, getStoredToken, setStoredToken, streamChat } from './api';
import { AuthModal } from './components/AuthModal';
import { ProfileModal } from './components/ProfileModal';
import { CartPanel } from './components/CartPanel';
import { ToolTrace } from './components/ToolTrace';
import { OrderTrackerCard } from './components/OrderTrackerCard';
import { BrowseDrawer } from './components/BrowseDrawer';
import { OrdersDrawer } from './components/OrdersDrawer';
import { GroupOrderView } from './components/GroupOrderView';

function renderInlineMarkdown(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, idx) => {
    if (p.startsWith('**') && p.endsWith('**')) {
      return <strong key={idx} className="font-semibold text-stone-900">{p.slice(2, -2)}</strong>;
    }
    if (p.startsWith('`') && p.endsWith('`')) {
      return (
        <code key={idx} className="font-mono text-[11px] bg-stone-100 border border-stone-200 px-1 py-0.5 rounded text-orange-700">
          {p.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{p}</React.Fragment>;
  });
}

function MessageMarkdown({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="space-y-1 text-sm leading-relaxed">
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1" />;
        if (line.startsWith('> ')) {
          return (
            <div key={i} className="border-l-2 border-amber-500 bg-amber-50 text-amber-900 px-3 py-1.5 rounded-r-lg text-xs">
              {renderInlineMarkdown(line.slice(2))}
            </div>
          );
        }
        if (line.startsWith('- ')) {
          return (
            <div key={i} className="flex gap-2 pl-1">
              <span className="text-orange-500 mt-1.5 w-1.5 h-1.5 rounded-full bg-orange-500 shrink-0" />
              <span>{renderInlineMarkdown(line.slice(2))}</span>
            </div>
          );
        }
        if (line.startsWith('_') && line.endsWith('_')) {
          return <p key={i} className="text-xs italic text-emerald-700">{line.slice(1, -1)}</p>;
        }
        return <p key={i}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

export default function App() {
  const [groupCode, setGroupCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('group');
  });

  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [provider, setProvider] = useState('builtin');
  const [suggestions, setSuggestions] = useState<{
    headline: string;
    weather_mood: string;
    suggestions: Array<{ label: string; prompt: string }>;
  } | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [activeTool, setActiveTool] = useState<{ tool: string; args: Record<string, unknown> } | null>(null);
  const [streamingTraces, setStreamingTraces] = useState<ToolCallTrace[]>([]);
  const [streamingText, setStreamingText] = useState('');

  const [cart, setCart] = useState<CartSummary | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);

  const [showProfile, setShowProfile] = useState(false);
  const [showBrowse, setShowBrowse] = useState(false);
  const [showOrders, setShowOrders] = useState(false);
  const [showMobileCart, setShowMobileCart] = useState(false);

  const [listening, setListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [groupBanner, setGroupBanner] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  const loadWorkspace = async () => {
    const [me, cartRes, hist, health] = await Promise.all([
      api.me(),
      api.cart(),
      api.chatHistory(),
      api.health(),
    ]);
    setUser(me.user);
    setSuggestions(me.suggestions);
    setCart(cartRes.cart);
    setMessages(hist.messages);
    setProvider(health.llm_provider);
    const lastPrev = [...hist.messages].reverse().find((m) => m.preview)?.preview || null;
    if (cartRes.cart.item_count > 0 && lastPrev) setPreview(lastPrev);
  };

  useEffect(() => {
    if (!getStoredToken()) {
      setBooting(false);
      return;
    }
    loadWorkspace()
      .catch(() => {
        setStoredToken(null);
        setUser(null);
      })
      .finally(() => setBooting(false));
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText, streamingTraces]);

  const speak = (text: string) => {
    if (!ttsEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const clean = text.replace(/[*_`>#-]/g, ' ').replace(/\s+/g, ' ').trim();
    const utter = new SpeechSynthesisUtterance(clean.slice(0, 320));
    utter.lang = 'en-IN';
    window.speechSynthesis.speak(utter);
  };

  const handleSend = async (raw?: string) => {
    const text = (raw ?? input).trim();
    if (!text || sending) return;
    setInput('');
    setSending(true);
    setStreamingText('');
    setStreamingTraces([]);
    setActiveTool(null);

    const tempUser: ChatMessage = {
      id: `local_${Date.now()}`,
      role: 'user',
      content: text,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUser]);

    let accumulated = '';
    const traces: ToolCallTrace[] = [];

    await streamChat(text, {
      onToolStart: (t) => setActiveTool({ tool: t.tool, args: t.args }),
      onToolEnd: (t) => {
        setActiveTool(null);
        traces.push(t);
        setStreamingTraces([...traces]);
      },
      onToken: (delta) => {
        accumulated += delta;
        setStreamingText(accumulated);
      },
      onCart: (c) => setCart(c),
      onPreview: (p) => setPreview(p),
      onOrder: () => setPreview(null),
      onDone: (msg) => {
        setMessages((prev) => [...prev, msg]);
        setStreamingText('');
        setStreamingTraces([]);
        setActiveTool(null);
        speak(msg.content);
      },
      onError: (err) => {
        setMessages((prev) => [
          ...prev,
          {
            id: `err_${Date.now()}`,
            role: 'assistant',
            content: `Something went wrong: ${err}`,
            created_at: new Date().toISOString(),
          },
        ]);
        setStreamingText('');
        setActiveTool(null);
      },
    });
    setSending(false);
  };

  const toggleVoice = () => {
    const SR =
      (window as unknown as { SpeechRecognition?: new () => Record<string, unknown> }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => Record<string, unknown> }).webkitSpeechRecognition;
    if (!SR) {
      alert('Voice input requires Chrome, Edge, or Safari with Web Speech API support.');
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const rec = new SR() as {
      lang: string;
      interimResults: boolean;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onend: () => void;
      onerror: () => void;
      start: () => void;
      stop: () => void;
    };
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript;
      if (transcript) {
        setInput(transcript);
        handleSend(transcript);
      }
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleShareGroup = async (restaurantId: string) => {
    try {
      const res = await api.createGroupOrder(restaurantId);
      const url = `${window.location.origin}${res.share_path}`;
      navigator.clipboard?.writeText(url).catch(() => {});
      setGroupBanner(url);
      setShowBrowse(false);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to create group order');
    }
  };

  const handleResetChat = async () => {
    await api.clearChatHistory();
    setMessages([]);
    setPreview(null);
  };

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setStoredToken(null);
    setUser(null);
    setMessages([]);
    setCart(null);
    setPreview(null);
  };

  if (groupCode) {
    return (
      <GroupOrderView
        code={groupCode}
        isHostLoggedIn={Boolean(user)}
        onExit={() => {
          window.history.replaceState({}, '', '/');
          setGroupCode(null);
        }}
        onImported={(c) => setCart(c)}
      />
    );
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF8F5] text-stone-500 text-sm">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthModal
        onSuccess={() => {
          setBooting(true);
          loadWorkspace().finally(() => setBooting(false));
        }}
      />
    );
  }

  return (
    <div className="h-screen flex flex-col bg-[#FAF8F5] overflow-hidden">
      {/* Top Bar */}
      <header className="h-14 shrink-0 bg-white border-b border-stone-200 px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-orange-600 to-amber-500 text-white flex items-center justify-center shrink-0">
            <Utensils className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-extrabold tracking-tight text-stone-900">Twiggy Genie</span>
              <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-mono bg-stone-100 text-stone-600 px-1.5 py-0.5 rounded-full">
                MCP · {provider}
              </span>
            </div>
            <p className="text-[11px] text-stone-500 truncate hidden sm:block">
              {user.city} · {user.diet}
              {user.allergens.length > 0 ? ` · no ${user.allergens.join(', ')}` : ''} · ₹{user.budget} budget
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowBrowse(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-stone-200 text-stone-700 hover:bg-stone-50"
          >
            <Store className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Browse</span>
          </button>
          <button
            type="button"
            onClick={() => setShowOrders(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-stone-200 text-stone-700 hover:bg-stone-50"
          >
            <Receipt className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Orders</span>
          </button>
          <button
            type="button"
            onClick={() => setShowProfile(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-stone-200 text-stone-700 hover:bg-stone-50"
          >
            <Settings2 className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Profile</span>
          </button>
          <button
            type="button"
            onClick={() => setShowMobileCart(true)}
            className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-orange-600 text-white"
          >
            <ShoppingBag className="w-3.5 h-3.5" /> {cart?.item_count || 0}
          </button>
          <button
            type="button"
            onClick={handleResetChat}
            title="New chat"
            className="p-1.5 rounded-xl text-stone-400 hover:text-stone-700 hover:bg-stone-100"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleLogout}
            title="Log out"
            className="p-1.5 rounded-xl text-stone-400 hover:text-red-600 hover:bg-red-50"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {groupBanner && (
        <div className="bg-orange-50 border-b border-orange-200 px-4 py-2 text-xs text-orange-900 flex items-center justify-between gap-2">
          <span>
            Group order link copied! Share:{' '}
            <a href={groupBanner} className="font-mono underline font-semibold">{groupBanner}</a>
          </span>
          <button type="button" onClick={() => setGroupBanner(null)} className="text-orange-700 font-semibold">
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex-1 flex min-h-0">
        {/* Chat Column */}
        <main className="flex-1 flex flex-col min-w-0">
          <div className="flex-1 overflow-y-auto scrollbar-thin px-4 py-6">
            <div className="max-w-2xl mx-auto space-y-5">
              {messages.length === 0 && !sending && (
                <div className="py-8 space-y-6">
                  <div className="text-center space-y-2">
                    <div className="w-14 h-14 rounded-3xl bg-gradient-to-br from-orange-500 to-amber-400 text-white flex items-center justify-center mx-auto shadow-lg shadow-orange-200">
                      <Sparkles className="w-7 h-7" />
                    </div>
                    <h2 className="text-2xl font-extrabold tracking-tight text-stone-900">
                      {suggestions?.headline || `Hey ${user.name.split(' ')[0]}, what are you craving?`}
                    </h2>
                    {suggestions?.weather_mood && (
                      <p className="inline-flex items-center gap-1.5 text-xs text-stone-500 bg-white border border-stone-200 px-3 py-1 rounded-full">
                        <CloudSun className="w-3.5 h-3.5 text-amber-500" /> {suggestions.weather_mood}
                      </p>
                    )}
                  </div>

                  <div className="grid sm:grid-cols-2 gap-2.5">
                    {(suggestions?.suggestions || []).map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        onClick={() => handleSend(s.prompt)}
                        className="text-left rounded-2xl border border-stone-200 bg-white p-3.5 hover:border-orange-300 hover:shadow-sm transition"
                      >
                        <p className="font-semibold text-sm text-stone-900">{s.label}</p>
                        <p className="text-xs text-stone-500 mt-0.5 line-clamp-1">"{s.prompt}"</p>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => handleSend('bhai kuch spicy veg under 300 bhej do')}
                      className="text-left rounded-2xl border border-stone-200 bg-white p-3.5 hover:border-orange-300 hover:shadow-sm transition"
                    >
                      <p className="font-semibold text-sm text-stone-900">Try Hinglish</p>
                      <p className="text-xs text-stone-500 mt-0.5">"bhai kuch spicy veg under 300 bhej do"</p>
                    </button>
                  </div>

                  <div className="flex items-center justify-center gap-2 text-[11px] text-emerald-800">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>
                      Every tool call runs over MCP with server-side diet, allergen, ₹2,000, and prompt-injection guards.
                    </span>
                  </div>
                </div>
              )}

              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div className={msg.role === 'user' ? 'max-w-[82%]' : 'w-full max-w-[92%]'}>
                    {msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0 && (
                      <ToolTrace traces={msg.tool_calls} />
                    )}
                    <div
                      className={`rounded-2xl px-4 py-3 ${
                        msg.role === 'user'
                          ? 'bg-stone-900 text-white text-sm'
                          : 'bg-white border border-stone-200 text-stone-800 shadow-xs'
                      }`}
                    >
                      {msg.role === 'user' ? msg.content : <MessageMarkdown content={msg.content} />}
                    </div>

                    {msg.role === 'assistant' && msg.order && (
                      <div className="mt-2.5">
                        <OrderTrackerCard initialOrder={msg.order} compact />
                      </div>
                    )}

                    {msg.role === 'assistant' && msg.preview && !msg.order && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() =>
                            handleSend(
                              msg.preview?.requires_high_value_confirmation
                                ? `yes, confirm high-value order ₹${msg.preview.cart.total}`
                                : 'yes'
                            )
                          }
                          className="px-3 py-1.5 rounded-xl bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700 disabled:opacity-50"
                        >
                          {msg.preview.requires_high_value_confirmation
                            ? `Confirm ₹${msg.preview.cart.total}`
                            : 'Yes, place order'}
                        </button>
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => handleSend('make it two')}
                          className="px-3 py-1.5 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-medium hover:bg-stone-50"
                        >
                          Make it two
                        </button>
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => handleSend('swap for something less spicy')}
                          className="px-3 py-1.5 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-medium hover:bg-stone-50"
                        >
                          Swap less spicy
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {sending && (
                <div className="w-full max-w-[92%]">
                  <ToolTrace traces={streamingTraces} activeTool={activeTool} />
                  {streamingText && (
                    <div className="rounded-2xl px-4 py-3 bg-white border border-stone-200 text-stone-800 shadow-xs">
                      <MessageMarkdown content={streamingText} />
                    </div>
                  )}
                  {!streamingText && !activeTool && streamingTraces.length === 0 && (
                    <div className="inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 bg-white border border-stone-200 text-xs text-stone-500">
                      <span className="w-2 h-2 rounded-full bg-orange-500 animate-pulse" />
                      Genie is connecting to Twiggy MCP...
                    </div>
                  )}
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          </div>

          {/* Composer */}
          <div className="shrink-0 border-t border-stone-200 bg-white px-4 py-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              className="max-w-2xl mx-auto flex items-center gap-2"
            >
              <button
                type="button"
                onClick={toggleVoice}
                title={listening ? 'Stop listening' : 'Voice order (speech-to-text)'}
                className={`p-2.5 rounded-xl border transition shrink-0 ${
                  listening
                    ? 'bg-red-600 text-white border-red-600 animate-pulse'
                    : 'bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100'
                }`}
              >
                {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder='Ask Genie... e.g. "spicy veg under 300 in 30 mins" or "make it two"'
                className="flex-1 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 focus:bg-white transition"
              />

              <button
                type="button"
                onClick={() => setTtsEnabled((v) => !v)}
                title="Toggle spoken replies"
                className={`p-2.5 rounded-xl border transition shrink-0 hidden sm:flex ${
                  ttsEnabled
                    ? 'bg-orange-50 text-orange-700 border-orange-200'
                    : 'bg-stone-50 text-stone-400 border-stone-200 hover:text-stone-700'
                }`}
              >
                {ttsEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>

              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="px-4 py-2.5 rounded-xl bg-orange-600 text-white font-semibold text-sm hover:bg-orange-700 disabled:opacity-40 transition flex items-center gap-1.5 shrink-0"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </form>
          </div>
        </main>

        {/* Desktop Live Cart Sidebar */}
        <div className="hidden lg:block w-80 xl:w-96 shrink-0">
          <CartPanel
            user={user}
            cart={cart}
            preview={preview}
            onCartChange={setCart}
            onPreviewChange={setPreview}
            onOrderPlaced={(o) => {
              setMessages((prev) => [
                ...prev,
                {
                  id: `ord_${Date.now()}`,
                  role: 'assistant',
                  content: `Order **${o.id}** placed from **${o.restaurant_name}** (₹${o.total}). Tracking updates will stream live below!`,
                  created_at: new Date().toISOString(),
                  order: o,
                },
              ]);
            }}
            onShareGroup={handleShareGroup}
          />
        </div>
      </div>

      {/* Mobile Cart Drawer */}
      {showMobileCart && (
        <div className="fixed inset-0 z-50 lg:hidden bg-stone-900/40 flex justify-end">
          <div className="w-full max-w-sm h-full relative">
            <button
              type="button"
              onClick={() => setShowMobileCart(false)}
              className="absolute left-3 top-3 z-10 px-2.5 py-1 rounded-lg bg-white border border-stone-200 text-xs font-semibold"
            >
              Close
            </button>
            <CartPanel
              user={user}
              cart={cart}
              preview={preview}
              onCartChange={setCart}
              onPreviewChange={setPreview}
              onOrderPlaced={(o) => {
                setShowMobileCart(false);
                setMessages((prev) => [
                  ...prev,
                  {
                    id: `ord_${Date.now()}`,
                    role: 'assistant',
                    content: `Order **${o.id}** placed (₹${o.total}).`,
                    created_at: new Date().toISOString(),
                    order: o,
                  },
                ]);
              }}
              onShareGroup={handleShareGroup}
            />
          </div>
        </div>
      )}

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onUpdated={(updated) => {
            setUser(updated);
            loadWorkspace();
          }}
        />
      )}

      {showBrowse && (
        <BrowseDrawer
          city={user.city}
          onClose={() => setShowBrowse(false)}
          onCartChange={(c) => {
            setCart(c);
            setPreview(null);
          }}
          onShareGroup={handleShareGroup}
        />
      )}

      {showOrders && <OrdersDrawer onClose={() => setShowOrders(false)} />}
    </div>
  );
}
