import { type Bot, LOOK_AROUND_LABELS, WORKER_FAST_MODES } from "../shared/bots";
import type { HomeData } from "../shared/bots";

export type FollowUpRow = HomeData["followUps"][number];

// The words Settings shows for each worker mode, per provider.
export function workerModeChoices(provider: string): Array<{ value: "fast" | "chat"; label: string }> {
  const fast = WORKER_FAST_MODES[provider.split("/")[0]];
  return [
    ...(fast ? [{ value: "fast" as const, label: `Fast: ${fast.label}` }] : []),
    { value: "chat", label: "Same as chat" },
  ];
}

export function workerModeHint(bot: Pick<Bot, "provider" | "workerMode">): string {
  const fast = WORKER_FAST_MODES[bot.provider.split("/")[0]];
  if (bot.workerMode.kind === "chat" || !fast) return "Workers ask for approval the same way this bot's chats do.";
  return fast.checked
    ? `Workers run in their own worktree without stopping for routine approvals. ${fast.label} still checks risky actions.`
    : `Workers run in their own worktree and approve every action themselves. There is no safety check.`;
}

export function workerModeSummary(bot: Pick<Bot, "provider" | "workerMode" | "wakeOnEvents" | "followUp">): string {
  const fast = WORKER_FAST_MODES[bot.provider.split("/")[0]];
  const mode = bot.workerMode.kind === "fast" && fast ? fast.label : "Same as chat";
  const follow = bot.followUp.on ? `follow-up ${LOOK_AROUND_LABELS[bot.followUp.every].toLowerCase()}` : "follow-up off";
  return `${mode} · ${bot.wakeOnEvents ? "told when workers end" : "not told when workers end"} · ${follow}`;
}

const RESULT_WORDS: Record<FollowUpRow["result"], string> = {
  sent: "Sent",
  nothing: "Nothing to follow up",
  escalated: "Nothing sent",
  "skipped-permission": "Skipped: Home Chat was waiting on your approval",
  "skipped-paused": "Skipped: bot paused",
  failed: "Not sent",
  uncertain: "Delivery uncertain, not resent",
};

export function followUpLine(row: FollowUpRow): string {
  const parts = [RESULT_WORDS[row.result]];
  if (row.items.length) parts.push(`${row.items.length} ${row.items.length === 1 ? "item" : "items"}`);
  if (row.escalated.length) parts.push(`${row.escalated.map((n) => `#${n}`).join(", ")} moved to Needs you`);
  if (row.note && (row.result === "failed" || row.result === "uncertain")) parts.push(row.note);
  return parts.join(" · ");
}
