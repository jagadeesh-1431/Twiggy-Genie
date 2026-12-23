import { config, detectLlmProvider } from '../config.js';
import { getPreferenceMemory } from '../commerce.js';
import { buildGenieSystemPrompt } from './prompts.js';
import { connectToTwiggyMcp } from './mcpClient.js';
import { callGemini, callOpenAiCompatible, type LlmMessage } from './llm.js';
import { runBuiltinAgentTurn, type GenieTurnOutput } from './fallback.js';
import type {
  CartSummary,
  ChatMessage,
  Order,
  OrderPreview,
  ToolCallTrace,
  UserProfile,
} from '../../shared/types.js';

export interface RunGenieOptions {
  user: UserProfile;
  bearerToken: string;
  userMessage: string;
  history: ChatMessage[];
  mcpUrl?: string;
  forceProvider?: 'gemini' | 'groq' | 'openrouter' | 'openai' | 'builtin';
  onToolStart?: (t: { id: string; tool: string; args: Record<string, unknown> }) => void;
  onToolEnd?: (t: ToolCallTrace) => void;
}

export async function runGenieTurn(opts: RunGenieOptions): Promise<GenieTurnOutput> {
  const mcpUrl = opts.mcpUrl || `http://127.0.0.1:${config.port}/mcp`;
  const provider = opts.forceProvider || detectLlmProvider();
  const mcp = await connectToTwiggyMcp(mcpUrl, opts.bearerToken);

  try {
    if (provider === 'builtin') {
      return await runBuiltinAgentTurn(opts.user, opts.userMessage, opts.history, mcp, {
        onToolStart: opts.onToolStart,
        onToolEnd: opts.onToolEnd,
      });
    }

    const prefs = getPreferenceMemory(opts.user);
    const systemPrompt = buildGenieSystemPrompt(opts.user, prefs);
    const llmMessages: LlmMessage[] = [
      ...opts.history.slice(-10).map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      })),
      { role: 'user', content: opts.userMessage },
    ];

    const toolCalls: ToolCallTrace[] = [];
    let preview: OrderPreview | null = null;
    let order: Order | null = null;
    let cart: CartSummary | null = null;
    let totalIn = 0;
    let totalOut = 0;
    let totalCost = 0;
    let finalText = '';

    for (let step = 0; step < 8; step++) {
      const turn =
        provider === 'gemini'
          ? await callGemini(systemPrompt, llmMessages, mcp.tools)
          : await callOpenAiCompatible(provider, systemPrompt, llmMessages, mcp.tools);

      totalIn += turn.inputTokens;
      totalOut += turn.outputTokens;
      totalCost += turn.estimatedCostUsd;

      if (turn.toolCalls.length === 0) {
        finalText = turn.text;
        break;
      }

      llmMessages.push({
        role: 'assistant',
        content: turn.text,
        toolCalls: turn.toolCalls,
        rawGeminiParts: turn.rawGeminiParts,
      });

      for (const tc of turn.toolCalls) {
        const res = await mcp.callTool(tc.name, tc.args, opts.onToolStart, opts.onToolEnd);
        toolCalls.push(res.trace);
        if (!res.isError) {
          if (tc.name === 'preview_order') preview = res.data as unknown as OrderPreview;
          if (tc.name === 'place_order' && res.data.order) order = res.data.order as Order;
          if (res.data.cart) cart = res.data.cart as CartSummary;
        }
        llmMessages.push({
          role: 'tool',
          toolCallId: tc.id,
          toolName: tc.name,
          content: JSON.stringify(res.data),
        });
      }
    }

    // If the model hit the step cap without emitting text, ask for one final summary turn with no tools.
    if (!finalText) {
      llmMessages.push({
        role: 'user',
        content:
          'Stop calling tools now and give the user a clear, concise final reply based on what you found so far. If an exact dish was unavailable, explain clearly and suggest the closest safe option. Remember to mention that orders above ₹2,000 require a second confirmation.',
      });
      const wrapUp =
        provider === 'gemini'
          ? await callGemini(systemPrompt, llmMessages, [])
          : await callOpenAiCompatible(provider, systemPrompt, llmMessages, []);
      totalIn += wrapUp.inputTokens;
      totalOut += wrapUp.outputTokens;
      totalCost += wrapUp.estimatedCostUsd;
      finalText = wrapUp.text;
    }

    return {
      reply: finalText || (preview ? `Preview ready (₹${preview.cart.total}). Reply "yes" to place the order.` : 'I checked available options—could you clarify or adjust your preferences?'),
      toolCalls,
      preview,
      order,
      cart,
      meta: {
        provider,
        high_value_prompt: Boolean(preview?.requires_high_value_confirmation),
        clarifying: finalText.trim().endsWith('?') && !preview,
        input_tokens: totalIn,
        output_tokens: totalOut,
        estimated_cost_usd: Number(totalCost.toFixed(6)),
      },
    };
  } catch (err) {
    console.warn(`[genie] LLM provider "${provider}" failed, falling back to builtin MCP agent:`, err);
    return await runBuiltinAgentTurn(opts.user, opts.userMessage, opts.history, mcp, {
      onToolStart: opts.onToolStart,
      onToolEnd: opts.onToolEnd,
    });
  } finally {
    await mcp.close();
  }
}
