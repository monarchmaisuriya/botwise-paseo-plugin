import { z } from "zod";

// A bot's item question, rendered as a card in the chat where it asked. The server reads the item of the bot that
// owns that chat, so a card can only ever show and answer its own bot's item.
export const QUESTION_CARD = { kind: "botwise-question", version: 1 } as const;
// Only the item number travels with the card; the bot is looked up from the chat the card is drawn in.
export const questionCardSchema = z.object({ item: z.number().int().positive() });
export type QuestionCard = z.infer<typeof questionCardSchema>;

const BOT_TOOL = /^(?:mcp__paseo__)?bot_item_set$/;

function parse(value: unknown): unknown {
  if (typeof value !== "string" || value.length > 100_000) return value;
  try { return JSON.parse(value); } catch { return value; }
}

// The card for a completed bot_item_set call that asked the owner something, or null. The item number is the call's
// own input, never text from the output, which holds titles and questions the bot (or a message it read) wrote.
export function questionCardOf(call: { name: string; status: string; error?: unknown; detail?: unknown }): QuestionCard | null {
  if (!BOT_TOOL.test(call.name) || call.status !== "completed" || call.error) return null;
  const detail = call.detail as { input?: unknown } | null;
  if (!detail || typeof detail !== "object") return null;
  const input = parse(detail.input) as { asks?: unknown[]; item?: unknown } | null;
  if (!input || !Array.isArray(input.asks) || !input.asks.length) return null;
  const parsed = questionCardSchema.safeParse({ item: input.item });
  return parsed.success ? parsed.data : null;
}
