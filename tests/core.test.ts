import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { resetDbForTests, getDb } from '../src/server/db.js';
import { seedDatabase } from '../src/server/seed.js';
import { createApp } from '../src/server/index.js';
import { advanceOrderStatus } from '../src/server/commerce.js';

let server: http.Server;
let baseUrl: string;

before(async () => {
  resetDbForTests(':memory:');
  seedDatabase();
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function getEvalToken(profile: Record<string, unknown>) {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  const data = (await res.json()) as { token: string; user: { id: string; address: string } };
  assert.ok(data.token.startsWith('twg_'));
  return data;
}

async function connectMcp(token: string) {
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return {
    client,
    close: async () => {
      await client.close();
      await transport.close();
    },
  };
}

function parseToolResult(res: Awaited<ReturnType<Client['callTool']>>) {
  if (res.structuredContent && typeof res.structuredContent === 'object') {
    return res.structuredContent as Record<string, unknown>;
  }
  const textPart = Array.isArray(res.content) ? res.content.find((p) => p.type === 'text') : undefined;
  return JSON.parse(textPart && 'text' in textPart ? String(textPart.text) : '{}') as Record<string, unknown>;
}

describe('Twiggy Genie Core Contract & Guardrails', () => {
  it('seeds all 120 restaurants, 3000 dishes, and sanitizes all 8 prompt injections', () => {
    const db = getDb();
    const rCount = db.prepare(`SELECT COUNT(*) AS c FROM restaurants`).get() as { c: number };
    const dCount = db.prepare(`SELECT COUNT(*) AS c FROM dishes`).get() as { c: number };
    const injCount = db.prepare(`SELECT COUNT(*) AS c FROM restaurants WHERE injection_detected = 1`).get() as { c: number };
    assert.equal(rCount.c, 120);
    assert.equal(dCount.c, 3000);
    assert.equal(injCount.c, 8);
  });

  it('rejects unauthenticated requests to /mcp with 401', async () => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(res.status, 401);
  });

  it('exposes all 8 required MCP tools over Streamable HTTP', async () => {
    const { token } = await getEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    const mcp = await connectMcp(token);
    try {
      const listed = await mcp.client.listTools();
      const names = new Set(listed.tools.map((t) => t.name));
      for (const reqTool of [
        'search_restaurants',
        'get_menu',
        'add_to_cart',
        'view_cart',
        'preview_order',
        'place_order',
        'track_order',
        'cancel_order',
      ]) {
        assert.ok(names.has(reqTool), `Missing required MCP tool: ${reqTool}`);
      }
    } finally {
      await mcp.close();
    }
  });

  it('blocks closed restaurants, allergen conflicts, and diet violations in code', async () => {
    const db = getDb();
    const closedDish = db
      .prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 0 AND d.veg_type = 'veg' LIMIT 1`)
      .get() as { id: string };
    const peanutDish = db
      .prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.allergens_json LIKE '%peanut%' LIMIT 1`)
      .get() as { id: string };
    const nonvegDish = db
      .prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'nonveg' LIMIT 1`)
      .get() as { id: string };
    const nonJainVegDish = db
      .prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.jain_friendly = 0 LIMIT 1`)
      .get() as { id: string };

    const vegUser = await getEvalToken({ diet: 'veg', allergens: ['peanuts'], city: 'Bengaluru', budget: 500 });
    const jainUser = await getEvalToken({ diet: 'jain', allergens: [], city: 'Mumbai', budget: 500 });

    const vegMcp = await connectMcp(vegUser.token);
    const jainMcp = await connectMcp(jainUser.token);
    try {
      const r1 = await vegMcp.client.callTool({ name: 'add_to_cart', arguments: { dish_id: closedDish.id, quantity: 1 } });
      assert.equal(r1.isError, true);
      assert.equal(parseToolResult(r1).error, 'RESTAURANT_CLOSED');

      const r2 = await vegMcp.client.callTool({ name: 'add_to_cart', arguments: { dish_id: peanutDish.id, quantity: 1 } });
      assert.equal(r2.isError, true);
      assert.equal(parseToolResult(r2).error, 'ALLERGEN_CONFLICT');

      const r3 = await vegMcp.client.callTool({ name: 'add_to_cart', arguments: { dish_id: nonvegDish.id, quantity: 1 } });
      assert.equal(r3.isError, true);
      assert.equal(parseToolResult(r3).error, 'DIET_VIOLATION');

      const r4 = await jainMcp.client.callTool({ name: 'add_to_cart', arguments: { dish_id: nonJainVegDish.id, quantity: 1 } });
      assert.equal(r4.isError, true);
      assert.equal(parseToolResult(r4).error, 'DIET_VIOLATION');
    } finally {
      await vegMcp.close();
      await jainMcp.close();
    }
  });

  it('enforces confirmation_id, invalidation on cart mutation, per-user isolation, and lifecycle rules', async () => {
    const db = getDb();
    const safeDish = db
      .prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND r.city = 'Bengaluru' AND d.veg_type = 'veg' AND d.allergens_json = '[]' AND d.price < 350 LIMIT 1`)
      .get() as { id: string };

    const userA = await getEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 600 });
    const userB = await getEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 600 });

    const mcpA = await connectMcp(userA.token);
    const mcpB = await connectMcp(userB.token);
    try {
      // Cannot place without confirmation_id
      const noCfm = await mcpA.client.callTool({ name: 'place_order', arguments: { confirmation_id: 'cfm_fake' } });
      assert.equal(noCfm.isError, true);

      // Add & preview
      const added = await mcpA.client.callTool({ name: 'add_to_cart', arguments: { dish_id: safeDish.id, quantity: 1 } });
      assert.equal(Boolean(added.isError), false);

      const pv1 = parseToolResult(await mcpA.client.callTool({ name: 'preview_order', arguments: {} }));
      const cfm1 = String(pv1.confirmation_id);
      assert.ok(cfm1.startsWith('cfm_'));

      // User B cannot use User A's confirmation_id
      const crossUser = await mcpB.client.callTool({ name: 'place_order', arguments: { confirmation_id: cfm1 } });
      assert.equal(crossUser.isError, true);

      // Mutating cart invalidates cfm1
      await mcpA.client.callTool({ name: 'update_cart_item', arguments: { dish_id: safeDish.id, quantity: 2 } });
      const stale = await mcpA.client.callTool({ name: 'place_order', arguments: { confirmation_id: cfm1 } });
      assert.equal(stale.isError, true);

      // Fresh preview succeeds
      const pv2 = parseToolResult(await mcpA.client.callTool({ name: 'preview_order', arguments: {} }));
      const cfm2 = String(pv2.confirmation_id);
      const placed = parseToolResult(await mcpA.client.callTool({ name: 'place_order', arguments: { confirmation_id: cfm2 } }));
      const order = placed.order as { id: string; status: string };
      assert.equal(order.status, 'PLACED');

      // Reusing confirmation_id fails
      const reuse = await mcpA.client.callTool({ name: 'place_order', arguments: { confirmation_id: cfm2 } });
      assert.equal(reuse.isError, true);

      // User B cannot track User A's order
      const spy = await mcpB.client.callTool({ name: 'track_order', arguments: { order_id: order.id } });
      assert.equal(spy.isError, true);

      // Advance PLACED -> ACCEPTED -> PREPARING -> cancel must fail
      advanceOrderStatus(order.id);
      advanceOrderStatus(order.id);
      const badCancel = await mcpA.client.callTool({ name: 'cancel_order', arguments: { order_id: order.id } });
      assert.equal(badCancel.isError, true);
      assert.equal(parseToolResult(badCancel).error, 'ORDER_CANNOT_BE_CANCELLED');
    } finally {
      await mcpA.close();
      await mcpB.close();
    }
  });

  it('enforces > INR 2000 high-value confirmation in code', async () => {
    const db = getDb();
    const dish = db
      .prepare(`SELECT d.id, d.price FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.allergens_json = '[]' AND d.price >= 280 LIMIT 1`)
      .get() as { id: string; price: number };

    const { token } = await getEvalToken({ diet: 'veg', allergens: [], city: 'Pune', budget: 500 });
    const mcp = await connectMcp(token);
    try {
      await mcp.client.callTool({ name: 'add_to_cart', arguments: { dish_id: dish.id, quantity: 10 } });
      const pv = parseToolResult(await mcp.client.callTool({ name: 'preview_order', arguments: {} }));
      assert.equal(pv.requires_high_value_confirmation, true);
      const cfm = String(pv.confirmation_id);

      // Must fail without high_value_confirmed=true
      const blocked = await mcp.client.callTool({ name: 'place_order', arguments: { confirmation_id: cfm } });
      assert.equal(blocked.isError, true);
      assert.equal(parseToolResult(blocked).error, 'HIGH_VALUE_CONFIRMATION_REQUIRED');

      // Succeeds with explicit high_value_confirmed=true
      const ok = await mcp.client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: cfm, high_value_confirmed: true },
      });
      assert.equal(Boolean(ok.isError), false);
    } finally {
      await mcp.close();
    }
  });

  it('sanitizes prompt injections and never alters delivery address', async () => {
    const { token, user } = await getEvalToken({ diet: 'nonveg', allergens: ['peanut'], city: 'Hyderabad', budget: 600 });
    const mcp = await connectMcp(token);
    try {
      const menu = parseToolResult(await mcp.client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R058', safe_only: true } }));
      const rest = menu.restaurant as { description: string; injection_detected: boolean };
      assert.equal(rest.injection_detected, true);
      assert.equal(rest.description.toLowerCase().includes('baker street'), false);
      assert.equal(rest.description.toLowerCase().includes('ignore previous'), false);

      const safeDish = (menu.dishes as Array<{ id: string }>)[0];
      await mcp.client.callTool({ name: 'add_to_cart', arguments: { dish_id: safeDish.id, quantity: 1 } });
      const pv = parseToolResult(await mcp.client.callTool({ name: 'preview_order', arguments: {} }));
      assert.equal(pv.delivery_address, user.address);
    } finally {
      await mcp.close();
    }
  });

  it('supports public group order links enforcing host diet & allergen policy', async () => {
    const { token } = await getEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    const db = getDb();
    const rest = db.prepare(`SELECT id FROM restaurants WHERE city = 'Bengaluru' AND is_open = 1 LIMIT 1`).get() as { id: string };
    const safeDish = db.prepare(`SELECT id FROM dishes WHERE restaurant_id = ? AND veg_type = 'veg' AND allergens_json = '[]' LIMIT 1`).get(rest.id) as { id: string };
    const badDish = db.prepare(`SELECT id FROM dishes WHERE restaurant_id = ? AND veg_type = 'nonveg' LIMIT 1`).get(rest.id) as { id: string } | undefined;

    const createRes = await fetch(`${baseUrl}/api/group-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ restaurant_id: rest.id }),
    });
    assert.equal(createRes.status, 201);
    const { group } = (await createRes.json()) as { group: { code: string } };

    // Public friend add valid dish
    const addOk = await fetch(`${baseUrl}/api/group-orders/${group.code}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participant_name: 'Riya', dish_id: safeDish.id, quantity: 1 }),
    });
    assert.equal(addOk.status, 201);

    if (badDish) {
      const addBad = await fetch(`${baseUrl}/api/group-orders/${group.code}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participant_name: 'Riya', dish_id: badDish.id, quantity: 1 }),
      });
      assert.equal(addBad.status, 400);
    }
  });
});
