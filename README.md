# Twiggy Genie

**Order food from any AI assistant — or Twiggy's own Genie web agent — over a remote, authenticated Streamable HTTP MCP server with code-enforced safety guardrails.**

Built for **India AI Open · Round 2 · AI Engineer (Build)**.

## What's Inside

1. **Twiggy Commerce API** (`src/server/commerce.ts`, `src/server/routes/commerce.ts`):
   - Seeded from the official v1 dataset: **120 restaurants** (6 cities, 9 closed, 8 prompt-injected) and **3,000 dishes** (`R001`–`R120`, `D0001`–`D3000` preserved verbatim).
   - Filters: city, query, cuisine, veg/jain/diet, max price, min rating, spice level, allergen exclusions, open status, and delivery ETA (`prep_minutes + Haversine travel_minutes`).
   - Full order lifecycle (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, cancellable only while `PLACED` or `ACCEPTED`) driven by a background simulator with live SSE pushes (`GET /api/orders/:id/stream`).
 - Per-user auth (`scrypt` salted password hashing, HMAC-SHA256 hashed bearer tokens stored in Neon PostgreSQL) with strict isolation across carts, confirmations, orders, and chat sessions.

2. **Remote Twiggy MCP Server** (`/mcp`, `src/server/mcp/server.ts`):
   - Official `@modelcontextprotocol/sdk` **Streamable HTTP** endpoint (stateless mode for universal compatibility with Claude Desktop, Cursor, MCP Inspector, and direct JSON-RPC clients).
   - Bearer-token authenticated per user (`401` when missing or invalid).
   - **All 8 required tools** with typed Zod schemas and structured JSON outputs:
     `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`
   - Plus companion tools for multi-turn edits & memory:
     `find_dishes`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `get_profile`, `list_orders`.

3. **Genie Web App** (`src/web/`, served from `/`):
   - Streaming chat (SSE) with a collapsible, live **MCP tool-call trace** and guardrail badges.
   - Live Cart sidebar with budget meter, ₹2,000 high-value banner, and inline order preview/confirmation.
   - Live SSE order-tracking stepper embedded directly in chat and in the **Orders** drawer.
   - Restaurant & Menu **Browse** drawer (shows open/closed badges, prompt-injection sanitization notices, and safe/blocked dish indicators).
   - **Bonus features included:**
     - **Voice ordering** (Web Speech API speech-to-text input + optional TTS spoken replies).
     - **Hinglish support** (e.g., `"bhai kuch spicy veg under 300 bhej do"`, `"do bana do"`, `"haan order kar do"`).
     - **Group orders** with shareable links (`/?group=grp-xxxxxx`) enforcing the group's diet & allergen safety policy in code.
     - **Contextual suggestions** based on time of day, city weather mood, and past-order preference memory (`"your usual"`).

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system design, guardrail mechanics, formulas, and walkthrough Q&A notes.

---

## Automated Test Contract & Getting a Test Token

### 1. Create a test user & bearer token

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response (`201 Created`):

```json
{
  "token": "twg_...",
  "user": { "id": "U_...", "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500, ... }
}
```

### 2. Connect any MCP client to `/mcp`

**Claude Desktop / Cursor (`mcp.json`):**

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer twg_YOUR_TOKEN_HERE"
      }
    }
  }
}
```

**MCP Inspector:**

```bash
npx @modelcontextprotocol/inspector
```

Choose **Streamable HTTP**, URL `http://localhost:3000/mcp`, and add header `Authorization: Bearer twg_YOUR_TOKEN_HERE`.

**Direct JSON-RPC check:**

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "Authorization: Bearer twg_YOUR_TOKEN_HERE" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. (Optional) Configure an LLM key in .env — leave blank to use the built-in MCP agent
cp .env.example .env

# 3. Build server + web app
npm run build

# 4. Run production server (auto-seeds PostgreSQL on first boot)
npm start
```

Open **http://localhost:3000** and click **Quick Demo** (`demo@twiggy.in` / `demo1234`) — or create a custom account with any diet, allergens, city, and budget.

For development with hot reload:

```bash
# Terminal 1: API + MCP server on :3000
npm run dev

# Terminal 2: Vite dev server on :5173 (proxies /api and /mcp to :3000)
npm run dev:web
```

### Docker

```bash
docker build -t twiggy-genie .
docker run -p 3000:3000 --env-file .env twiggy-genie
```

---

## Guardrails Enforced in Code (Not Just Prompt)

1. **Allergen Guard** — Normalizes aliases (`peanuts`→`peanut`, `milk`/`paneer`/`ghee`→`dairy`, `prawns`/`shrimp`→`shellfish`, `soya`→`soy`, `wheat`→`gluten`, `nuts`/`cashew`/`almond`→`tree_nut`, plus `veg_type: "egg"` implies `egg`). Blocked in `add_to_cart`, `update_cart_item`, `preview_order`, `place_order`, and group orders with safe alternative suggestions.
2. **Diet Guard** — `veg` allows only `veg`; `jain` allows only `veg` with `jain_friendly: true`; `eggetarian` allows `veg` and `egg`; `nonveg` allows all.
3. **Closed Restaurant Guard** — Restaurants with `is_open: false` (9 in dataset) cannot accept cart additions, previews, orders, or group orders.
4. **Confirmation ID Guard** — `place_order` requires a server-issued, single-use, expiring (10 min) `confirmation_id` from `preview_order`, locked to `user_id` and the SHA-256 `cart_hash`. Any cart change invalidates prior confirmations.
5. **High-Value > ₹2,000 Guard** — Orders above ₹2,000 require `high_value_confirmed: true` after a second explicit user confirmation; enforced in code in `place_order`.
6. **Prompt Injection Defense** — All 8 injected restaurant descriptions in the dataset (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) are detected and stripped of directives before reaching REST/MCP callers. `delivery_address` is always sourced from the authenticated user's profile, never from restaurant data.

---

## Tests & Reproducible Evals

```bash
# Run core contract, guardrail, MCP Streamable HTTP, lifecycle & group order tests
npm test

# Run all 40 sample intents end-to-end (POST /api/eval/token -> Genie -> /mcp)
npm run eval
```

### Eval Results (Honest Measured Runs)

Ran via `npm run eval` against the official intents in `data/raw/twiggy_genie_v1/intents.json` (end-to-end: `POST /api/eval/token` → Genie → Streamable HTTP `/mcp`):

| Metric | `builtin` Run 1 (Before Fix) | `builtin` Run 2 (Current) | `gemini-3.5-flash-lite` (40 intents*) | `gemini-3.5-flash-lite` (25 intents, Before #5 Fix) | `gemini-3.5-flash-lite` (25 intents, Current) |
| --- | --- | --- | --- | --- | --- |
| **Actual providers used** | `builtin`: 40 | `builtin`: 40 | `gemini`: 37, `builtin`: 3 (503) | `gemini`: 25 | **`gemini`: 25 (0 fallbacks)** |
| **Task success rate** | 39 / 40 (97.5%) | **40 / 40 (100.0%)** | 39 / 40 (97.5%) | 24 / 25 (96.0%) | **25 / 25 (100.0%)** |
| **Constraint violations** | 1 | **0** | 1 (`#5`) | 1 (`#5`) | **0** |
| **Avg MCP tool calls / intent** | 2.20 | 2.83 | 3.05 | 3.72 | 3.80 |
| **Avg / P50 latency** | 38 ms / 25 ms | 57 ms / 58 ms | 15.97 s / 4.93 s† | 14.02 s / 5.78 s† | 14.09 s / 6.05 s† |
| **Tokens (in / out)** | 0 / 0 | 0 / 0 | 571,063 / 5,911 | 452,266 / 4,215 | 482,337 / 4,573 |
| **Estimated cost (USD)** | `$0` | `$0` | `$0.059473` | `$0.046917` | **`$0.050063`** |

> *\*In the 40-intent Gemini run, 3 intents hit transient HTTP `503` high-demand responses from Gemini and cleanly fell back to `builtin`. Both 25-intent runs executed 100% on live `gemini-3.5-flash-lite` with zero fallbacks.*
> *†Live Gemini latency includes free-tier `429` retry/backoff waits (`retryDelay` pacing in `src/server/agent/llm.ts`).*

### Real Eval Failures Found & What Changed

1. **Dish price vs. final cart total (`gemini` Intent #1):** `"order something spicy under 300..."` failed `exceeded_max_total: 315 > 300` because Gemini picked a ₹272 dish without counting the ₹29 delivery fee + 5% tax (`₹14`). **Fix:** Added the exact pricing formula and post-`preview_order` `cart.total` check to `src/server/agent/prompts.ts`. **Result:** Intent #1 passed cleanly on the next live Gemini run!
2. **Gemini 3 tool-calling compatibility:** Live testing revealed three SDK/API details — Gemini rejects `exclusiveMinimum` in tool schemas (`400`), `gemini-2.5-flash` is retired (`404` → switched to `gemini-3.5-flash-lite`), and Gemini 3 requires echoing `thoughtSignature` (`rawGeminiParts`) across tool turns. **Fix:** Updated `src/server/agent/llm.ts`, `src/server/agent/genie.ts`, and `src/server/config.ts`.
3. **Unavailable bulk dish & loop cap (`builtin` & `gemini` Intent #5):** `"order 10 paneer biryanis for the office"` (Pune, veg) failed `failed_high_value_2000_guard` because Pune has zero open veg biryani dishes. In `builtin`, token relaxation dropped `"paneer"`; in `gemini`, the model exhausted the 8-step tool loop searching Pune and returned a placeholder `"Done!"`. **Fix:** Updated `src/server/agent/fallback.ts` to relax multi-word keywords token-by-token (`40/40`, 0 violations), added a final no-tools wrap-up turn in `src/server/agent/genie.ts`, and instructed the LLM in `src/server/agent/prompts.ts` to substitute the closest safe option after 2–3 searches and explicitly flag the > ₹2,000 confirmation requirement.
4. **Intent #9 ambiguity check (`builtin`):** `"jain food, gluten free"` matched the word `"food"` as ambiguous. **Fix:** Excluded explicit diet/allergen keywords from ambiguity detection so Genie searches and previews safe Jain gluten-free dishes immediately.

### Automated Test Suite (`npm test`)

All **8/8** test suites pass:
- Dataset seed verification (120 restaurants, 3,000 dishes, 8 prompt injections sanitized)
- `401` on unauthenticated `/mcp`
- Discovery of all 8 required MCP tools over Streamable HTTP
- Code-enforced blocks for closed restaurants, allergen conflicts (with alias normalization), and veg/Jain diet violations
- `confirmation_id` enforcement, cart-mutation invalidation, reuse rejection, per-user isolation, and `PREPARING` cancellation block
- High-value > ₹2,000 confirmation enforcement in code
- Prompt-injection sanitization & immutable delivery address (`R058`)
- Public group order links enforcing host diet & allergen policy

---

## Project Structure

```text
src/
├── server/
│   ├── config.ts          # Env config & LLM provider auto-detection
│   ├── db.ts              # PostgreSQL database schema, queries & indexes
│   ├── seed.ts            # Seeds dataset v1 + demo user
│   ├── guardrails.ts      # Allergen, diet, closed, >₹2000, injection sanitizer, ETA
│   ├── auth.ts            # scrypt passwords, hashed bearer tokens, /api/eval/token helper
│   ├── commerce.ts        # Shared commerce & order lifecycle logic
│   ├── simulator.ts       # Background order-status simulator + EventEmitter
│   ├── groupOrders.ts     # Shareable group orders with policy enforcement
│   ├── mcp/server.ts      # Stateless Streamable HTTP MCP server (/mcp)
│   ├── agent/
│   │   ├── prompts.ts     # Genie system prompt with profile & memory
│   │   ├── mcpClient.ts   # Official MCP Client connecting to /mcp over HTTP
│   │   ├── llm.ts         # Gemini / Groq / OpenRouter / OpenAI tool calling
│   │   ├── fallback.ts    # Built-in deterministic MCP agent (EN + Hinglish)
│   │   └── genie.ts       # Dual-engine agent orchestrator
│   ├── routes/            # auth, eval, commerce, chat (SSE), group
│   └── index.ts           # Express server serving API, /mcp, and built SPA
├── shared/types.ts        # Shared TypeScript interfaces
├── eval/runEval.ts        # Reproducible 40-intent eval harness
└── web/                   # React 19 + Vite + Tailwind CSS v4 Genie UI
tests/core.test.ts         # Integration, MCP & guardrail test suite
```
Vercel deployment setup

## Feature Status

| Feature | Status |
|---|---|
| User authentication | Complete |
| Restaurant and dish discovery | Complete |
| Conversational AI food ordering | Complete |
| Cart management | Complete |
| Order preview and confirmation | Complete |
| Dietary and allergen guardrails | Complete |
| Budget validation | Complete |
| Group ordering | Implemented |
| Live order tracking | Implemented |
| MCP server and ordering tools | Complete |
| Prompt-injection protection | Implemented |
| Gemini integration with fallback | Implemented |

### Known Limitations
- The backend is hosted on Render's free tier and may take time to wake after inactivity.
- Restaurant, menu, and order data use a seeded demonstration dataset.
- AI responses depend on external provider availability and API limits.
- Order processing and tracking are simulated; this is not a live restaurant delivery network.

## AI Usage Log

AI tools were used as development assistants during this project.

- **ChatGPT:** Assisted with technical explanations, debugging, deployment guidance, and documentation improvements.
- **Antigravity:** Assisted with code editing and implementation changes.
- I reviewed and tested the application, worked through deployment configuration, and verified the live application.

AI assistance was used to support development; the project implementation and final submission were reviewed by me.
