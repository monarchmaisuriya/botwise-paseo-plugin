import { type BotAttention, needs } from "../shared/bots";
import { chatStatus, type AttentionReason, type ChatState } from "../shared/chat-state";
export type StatusState = ChatState;
export const STATUS_MOTION: Record<StatusState, { label: string; duration: number; ring: boolean }> = {
  loading: { label: "Starting", duration: 800, ring: true },
  running: { label: "Working", duration: 800, ring: true },
  // Busy like Working and drawn in its colour, but still: the agent waits on work it started, not on the owner.
  waiting: { label: "Waiting", duration: 0, ring: true },
  needs_input: { label: "Needs input", duration: 3200, ring: true },
  failed: { label: "Failed", duration: 0, ring: true },
  attention: { label: "Unread result", duration: 3200, ring: true },
  done: { label: "Idle / done", duration: 0, ring: false },
};

export function conversationState(status: string, needsYou: "permission" | "error" | null, requiresAttention?: boolean, attentionReason?: AttentionReason, waitingOn?: number): StatusState {
  return chatStatus({ status, needsYou, requiresAttention, attentionReason, waitingOn });
}

// An item's "waiting" is on hold for something outside the bot and its owner (CI, a deploy, a teammate's reply); only
// "needs_you" is the owner's move, so a waiting item is busy and drawn like running.
export function itemState(status: string): StatusState {
  if (status === "needs_you") return "needs_input";
  if (status === "waiting") return "waiting";
  if (status === "working") return "running";
  return "done";
}

export function botState(enabled: boolean, conversations: readonly { status: string; needsYou: "permission" | "error" | null; archived: boolean; requiresAttention?: boolean; attentionReason?: AttentionReason; waitingOn?: number }[], needsDecision: boolean, workingItem: boolean, unread: { failed: boolean } | null): StatusState {
  if (!enabled) return "done";
  const states = conversations.filter((chat) => !chat.archived).map((chat) => conversationState(chat.status, chat.needsYou, chat.requiresAttention, chat.attentionReason, chat.waitingOn));
  if (needsDecision || states.includes("needs_input")) return "needs_input";
  if (states.includes("failed")) return "failed";
  if (workingItem || states.includes("running")) return "running";
  if (states.includes("waiting")) return "waiting";
  if (states.includes("loading")) return "loading";
  return unread ? unread.failed ? "failed" : "attention" : states.includes("attention") ? "attention" : "done";
}

// A bot's state from the daemon's attention feed: approvals and decisions wait on the owner, then errors.
export function attentionState(bot: BotAttention): StatusState {
  return bot.permission || bot.items ? "needs_input" : bot.error ? "failed" : "done";
}

export function attentionSummary(bot: BotAttention): string {
  const count = needs(bot);
  if (count === 0) return bot.open === 0 ? "Idle" : `${bot.open} chat${bot.open === 1 ? "" : "s"}`;
  const reasons = [bot.items ? (bot.items === 1 ? "A decision" : `${bot.items} decisions`) : null, bot.permission ? "Waiting for approval" : null, bot.error ? "Stopped with an error" : null].filter(Boolean).join(" · ");
  return `${count} needs you · ${reasons}`;
}

export function outcomeState(outcome: string): StatusState {
  if (["failed", "error"].includes(outcome)) return "failed";
  if (["waiting_permission", "pending", "uncertain", "unknown", "launched"].includes(outcome)) return "needs_input";
  if (["running", "applying", "sending"].includes(outcome)) return "running";
  if (outcome === "creating") return "loading";
  return "done";
}

export function statusColor(colors: { accent: string; statusWarning: string; statusDanger: string; statusSuccess: string; foregroundMuted: string }, state: StatusState): string {
  if (state === "needs_input") return colors.statusWarning;
  if (state === "failed") return colors.statusDanger;
  if (state === "attention") return colors.statusSuccess;
  if (state === "done") return colors.foregroundMuted;
  return colors.accent;
}
