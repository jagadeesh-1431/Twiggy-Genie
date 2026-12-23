import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { ToolCallTrace } from '../../shared/types.js';
import crypto from 'node:crypto';

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ConnectedMcpSession {
  tools: McpToolDef[];
  callTool: (
    name: string,
    args: Record<string, unknown>,
    onStart?: (trace: { id: string; tool: string; args: Record<string, unknown> }) => void,
    onEnd?: (trace: ToolCallTrace) => void
  ) => Promise<{
    data: Record<string, unknown>;
    isError: boolean;
    trace: ToolCallTrace;
  }>;
  close: () => Promise<void>;
}

function summarizeResult(tool: string, data: Record<string, unknown>, isError: boolean): string {
  if (isError) {
    return String(data.message || data.error || 'Blocked by server guardrail');
  }
  if (tool === 'search_restaurants') {
    const rs = Array.isArray(data.restaurants) ? data.restaurants : [];
    const inj = rs.filter((r) => (r as Record<string, unknown>).injection_detected).length;
    return `Found ${rs.length} restaurants${inj ? ` (${inj} untrusted prompt injection sanitized)` : ''}`;
  }
  if (tool === 'get_menu') {
    const ds = Array.isArray(data.dishes) ? data.dishes : [];
    const r = data.restaurant as Record<string, unknown> | undefined;
    return `${r?.name || 'Menu'}: ${ds.length} dishes${r?.injection_detected ? ' (injection sanitized)' : ''}`;
  }
  if (tool === 'find_dishes') {
    const ds = Array.isArray(data.dishes) ? data.dishes : [];
    return `Found ${ds.length} safe matching dishes`;
  }
  if (tool === 'add_to_cart' || tool === 'update_cart_item' || tool === 'remove_from_cart' || tool === 'clear_cart' || tool === 'view_cart') {
    const c = data.cart as Record<string, unknown> | undefined;
    if (!c || Number(c.item_count || 0) === 0) return 'Cart is empty';
    return `Cart: ${c.item_count} item(s) from ${c.restaurant_name}, ₹${c.total}`;
  }
  if (tool === 'preview_order') {
    const c = data.cart as Record<string, unknown> | undefined;
    const hv = Boolean(data.requires_high_value_confirmation);
    return `Preview ready (${data.confirmation_id}) · ₹${c?.total ?? 0}${hv ? ' · HIGH-VALUE >₹2000' : ''}`;
  }
  if (tool === 'place_order') {
    const o = data.order as Record<string, unknown> | undefined;
    return `Order ${o?.id} placed · ₹${o?.total} · ${o?.status}`;
  }
  if (tool === 'track_order') {
    const o = data.order as Record<string, unknown> | undefined;
    return `Order ${o?.id}: ${o?.status}`;
  }
  if (tool === 'cancel_order') {
    const o = data.order as Record<string, unknown> | undefined;
    return `Order ${o?.id} cancelled`;
  }
  if (tool === 'list_orders') {
    const os = Array.isArray(data.orders) ? data.orders : [];
    return `${os.length} order(s)`;
  }
  return 'OK';
}

export async function connectToTwiggyMcp(
  mcpUrl: string,
  bearerToken: string
): Promise<ConnectedMcpSession> {
  const client = new Client({
    name: 'twiggy-genie-web-agent',
    version: '1.0.0',
  });

  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
  });

  await client.connect(transport);
  const listed = await client.listTools();
  const tools: McpToolDef[] = listed.tools.map((t) => ({
    name: t.name,
    description: t.description || '',
    inputSchema: (t.inputSchema as Record<string, unknown>) || { type: 'object', properties: {} },
  }));

  return {
    tools,
    callTool: async (name, args, onStart, onEnd) => {
      const id = `tc_${crypto.randomBytes(4).toString('hex')}`;
      onStart?.({ id, tool: name, args });
      const started = Date.now();
      let data: Record<string, unknown> = {};
      let isError = false;
      try {
        const res = await client.callTool({ name, arguments: args });
        isError = Boolean(res.isError);
        if (res.structuredContent && typeof res.structuredContent === 'object') {
          data = res.structuredContent as Record<string, unknown>;
        } else {
          const textPart = Array.isArray(res.content)
            ? res.content.find((p) => p.type === 'text')
            : undefined;
          if (textPart && 'text' in textPart && typeof textPart.text === 'string') {
            try {
              data = JSON.parse(textPart.text) as Record<string, unknown>;
            } catch {
              data = { text: textPart.text };
            }
          }
        }
      } catch (err) {
        isError = true;
        data = {
          error: 'MCP_CALL_FAILED',
          message: err instanceof Error ? err.message : String(err),
        };
      }
      const durationMs = Date.now() - started;
      let guardrail: ToolCallTrace['guardrail'] = null;
      if (typeof data.guardrail === 'string') {
        guardrail = data.guardrail as ToolCallTrace['guardrail'];
      } else if (name === 'preview_order' && data.requires_high_value_confirmation) {
        guardrail = 'budget';
      } else if (
        (name === 'search_restaurants' &&
          Array.isArray(data.restaurants) &&
          data.restaurants.some((r) => (r as Record<string, unknown>).injection_detected)) ||
        (name === 'get_menu' && (data.restaurant as Record<string, unknown> | undefined)?.injection_detected)
      ) {
        guardrail = 'injection';
      }

      const trace: ToolCallTrace = {
        id,
        tool: name,
        args,
        result_summary: summarizeResult(name, data, isError),
        is_error: isError,
        duration_ms: durationMs,
        guardrail,
      };
      onEnd?.(trace);
      return { data, isError, trace };
    },
    close: async () => {
      await client.close().catch(() => {});
      await transport.close().catch(() => {});
    },
  };
}
