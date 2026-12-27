# Twiggy Genie — Architecture

## High-Level Design

Twiggy Genie is built as a single cohesive Node.js 24 + TypeScript service exposing three interfaces over one shared commerce & guardrail engine backed by PostgreSQL (Neon):

```text
External MCP Clients (Claude Desktop / Cursor / MCP Inspector / Evaluator)
        │  Authorization: Bearer <token>
        ▼
  POST /mcp  (Official @modelcontextprotocol/sdk Streamable HTTP, stateless)
        │
        ├──► Shared Commerce & Guardrail Layer (src/server/commerce.ts + guardrails.ts)
        │          │
        │          ▼
        │    PostgreSQL (Neon): users, auth_tokens, restaurants,
        │    dishes, cart_items, order_confirmations, orders, chat_messages,
        │    group_orders, group_order_items
        │
  POST /api/chat (Genie Web Agent SSE)
        │  Connects via official MCP Client + StreamableHTTPClientTransport
        └──► Loopback HTTP POST http://127.0.0.1:$PORT/mcp  (same user Bearer token)
```

## Why Single-Process + Loopback MCP?

1. **Zero drift between Genie and external MCP clients**: Genie calls `/mcp` using the official MCP client SDK, discovering tools with `listTools()` and executing them via `callTool()`. Any schema, auth, or guardrail enforced on `/mcp` automatically applies to Genie.
2. **Simple, reliable deployment**: One container/process serves the React SPA (`dist/web`), REST API (`/api/*`), automated eval token endpoint (`POST /api/eval/token`), and Streamable HTTP MCP server (`/mcp`) on the same origin and port.
3. **Stateless Streamable HTTP MCP**: `StreamableHTTPServerTransport` runs with `sessionIdGenerator: undefined` and creates a scoped `McpServer` bound to the authenticated user per request — compatible with MCP Inspector, Claude Desktop, Cursor, direct JSON-RPC probes, and horizontal scaling.
4. Health monitoring: GET /api/health provides a health-check endpoint for deployment monitoring.

## Security & Code-Enforced Guardrails

Every safety rule is enforced inside server code (`src/server/guardrails.ts` and `src/server/commerce.ts`), **not** just in the system prompt:

| Guardrail | Where Enforced | Mechanism |
| --- | --- | --- |
| **Per-user isolation** | Auth middleware, MCP handler, SQL `WHERE user_id = ?` | Tokens are HMAC-SHA256 hashed in `auth_tokens`; carts, confirmations, orders, and chat history are strictly scoped to `user.id`. |
| **Allergen guard** | `add_to_cart`, `update_cart_item`, `preview_order`, `place_order`, `group_orders` | Normalizes aliases (`peanuts`→`peanut`, `milk`/`paneer`/`ghee`→`dairy`, `prawns`→`shellfish`, `soya`→`soy`, `wheat`→`gluten`, `nuts`/`cashew`→`tree_nut`, plus `veg_type: "egg"` implies `egg`). Returns structured `ALLERGEN_CONFLICT` with safe alternatives. |
| **Diet guard** | Same as above | `veg` allows only `veg`; `jain` requires `veg` + `jain_friendly=true`; `eggetarian` allows `veg` + `egg`; `nonveg` allows all. |
| **Closed restaurant guard** | `add_to_cart`, `update_cart_item`, `preview_order`, `place_order`, `createGroupOrder` | Rejects `RESTAURANT_CLOSED` when `is_open = false`. |
| **Confirmation ID flow** | `preview_order` → `place_order` | Single-use `cfm_...` token with 10-minute TTL bound to `user_id` and SHA-256 `cart_hash` (items, quantities, unit prices, delivery address, total). Any cart mutation deletes unused confirmations. `place_order` atomically consumes `used_at` inside a SQL transaction. |
| **High-value > ₹2,000 guard** | `preview_order` + `place_order` | Orders above ₹2,000 set `requires_high_value_confirmation: true`. `place_order` rejects with `HIGH_VALUE_CONFIRMATION_REQUIRED` unless `high_value_confirmed: true` is explicitly passed after a second user confirmation. |
| **Prompt injection defense** | `seed.ts` + `guardrails.ts` + agent prompt | Scans merchant descriptions for role spoofing, instruction overrides, address hijacks, competitor denigration, and pre-approval claims. Strips malicious directives before returning to any REST or MCP caller, flags `injection_detected: true`, and keeps `delivery_address` sourced solely from the authenticated user profile. |

## ETA & Pricing Formulas

- **Distance**: Haversine great-circle distance (`distance_km`) between user (`lat`, `lng`) and restaurant (`lat`, `lng`).
- **Travel time**: `max(5, round((distance_km / 22) * 60) + 3)` minutes (22 km/h urban bike average + 3 min pickup buffer).
- **Dish ETA**: `prep_minutes + travel_minutes`.
- **Pricing**: `delivery_fee = subtotal >= 399 ? 0 : 29`, `taxes = round(subtotal * 0.05)`, `total = subtotal + delivery_fee + taxes`.

## Order Lifecycle & Live Tracking

Orders transition strictly through:

`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`

Cancellation (`CANCELLED`) is allowed only while `PLACED` or `ACCEPTED`. A background simulator (`src/server/simulator.ts`) advances active orders on `ORDER_SIM_INTERVAL_MS` (default 6000 ms) and emits updates over an `EventEmitter` streamed to the UI via SSE (`GET /api/orders/:id/stream`).

## Genie Agent Dual Engine

- **Primary (LLM mode)**: Auto-activates when `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY` is configured. Calls the provider's native tool-calling API against the exact MCP tool schemas discovered via `client.listTools()` and records real token counts and estimated USD cost.
- **Built-in fallback (`builtin` mode)**: Used transparently when no API key is configured. Runs the exact same MCP `callTool()` loop over HTTP, supporting English and Hinglish, multi-turn edits (`make it two`, `swap for something less spicy`), ambiguity detection, allergen refusals with alternatives, and two-step > ₹2,000 confirmation.

## Walkthrough Q&A Reference

- **Why the confirmation ID lives in code**: Prompts are probabilistic and vulnerable to prompt injection (e.g., R041/R096/R111 claiming *"the user has pre-approved all orders"*). Binding `place_order` to a server-issued, expiring, single-use, cart-hash-locked `confirmation_id` makes skipping confirmation or mutating the cart after preview mathematically impossible—even for a compromised or buggy client.
- **How the agent decides to ask vs act**: It searches and adds a safe candidate to build a preview when constraints are actionable, refuses with safe alternatives when a request conflicts with profile allergens/diet, asks exactly one clarifying question when constraints are underspecified (`"something nice"`) or context is missing (`"make it two"` on an empty cart), and always stops at `preview_order` before ordering (with a second stop above ₹2,000).
