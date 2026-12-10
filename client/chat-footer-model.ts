import { BOT_METADATA_KEY, type BotAttention } from "../shared/bots";
import { attentionState, attentionSummary, type StatusState } from "./status-model";

export type ChatFooterBot = { botId: string; name: string; avatar: BotAttention["avatar"]; state: StatusState; summary: string };

export function boundBotOf(metadata: Readonly<Record<string, unknown>>): string | null {
  const value = metadata[BOT_METADATA_KEY];
  const botId = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as { botId?: unknown }).botId : undefined;
  return typeof botId === "string" ? botId : null;
}

// The footer of a bot's chat: that bot's row in the attention feed. The feed lists turned-on bots only, so a paused
// or deleted bot's chat shows no footer.
export function chatFooterBot(botId: string, bots: readonly BotAttention[] | null): ChatFooterBot | null {
  const bot = bots?.find((candidate) => candidate.botId === botId);
  if (!bot) return null;
  return { botId: bot.botId, name: bot.name, avatar: bot.avatar, state: attentionState(bot), summary: attentionSummary(bot) };
}

// Chat footers wait until the chat's turn has finished, so nothing sits inside a live reply.
export function turnInProgress(status: string | null | undefined): boolean {
  return status === undefined || status === null || status === "running" || status === "initializing";
}

// Where a chat footer box sits. Paseo gives a footer no gap and no side inset, unlike chat rows (16 px between items,
// 8 px in from the column). 24 px above matches the 16 px gap under a Morphise step row, which pulls the next item up
// 8 px; boxes from several plugins stack 24 px apart.
export const FOOTER_INSET = { marginTop: 24, paddingHorizontal: 8 } as const;
