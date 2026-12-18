import type { BotSummary } from "../shared/bots";

// Columns for the bot grid from the space it has: one on a phone, two on a narrow window, three when wide.
export function gridColumns(width: number, compact: boolean): number {
  if (compact || width < 560) return 1;
  return width < 900 ? 2 : 3;
}

export type CrewCard = { needs: number; working: number; automations: number | null; state: "paused" | "needs" | "working" | "idle"; line: string };

// What a bot card shows: three counts and a state, from what the list already carries.
export function crewCard(summary: BotSummary): CrewCard {
  const open = summary.conversations.filter((conversation) => !conversation.archived);
  const needs = open.filter((conversation) => conversation.needsYou).length + summary.items.needsYou;
  const working = open.filter((conversation) => conversation.status === "running" && !conversation.needsYou).length + summary.items.working;
  const state = !summary.bot.enabled ? "paused" : needs ? "needs" : working ? "working" : "idle";
  const line = state === "paused" ? "Paused" : state === "needs" ? `${needs} need${needs === 1 ? "s" : ""} you` : state === "working" ? `Working on ${working}` : summary.items.open ? `${summary.items.open} open item${summary.items.open === 1 ? "" : "s"}` : "Ready for work";
  return { needs, working, automations: summary.automations, state, line };
}

// Bots that need the owner first, then working ones, then the rest by most recent activity; paused last.
export function crewOrder(summaries: readonly BotSummary[]): BotSummary[] {
  const rank = { needs: 0, working: 1, idle: 2, paused: 3 } as const;
  const latest = (summary: BotSummary) => summary.conversations[0]?.updatedAt ?? summary.bot.updatedAt;
  return [...summaries].sort((a, b) => rank[crewCard(a).state] - rank[crewCard(b).state] || latest(b).localeCompare(latest(a)));
}
