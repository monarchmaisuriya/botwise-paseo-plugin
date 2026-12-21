import { type BotAttention, needs } from "../shared/bots";
import { chatStatus, type AttentionReason, type ChatState } from "../shared/chat-state";
export type StatusState = ChatState;
// Morphise's status spinner speeds: one turn per 0.9 s while busy, 2.4 s for everything else that shows a mark.
export const STATUS_SPIN_MS = { fast: 900, slow: 2400 } as const;
// A duration of 0 means no mark: a settled state has nothing to report, as in Morphise.
export const STATUS_MOTION: Record<StatusState, { label: string; duration: number }> = {
  loading: { label: "Starting", duration: STATUS_SPIN_MS.fast },
  running: { label: "Working", duration: STATUS_SPIN_MS.fast },
  // Busy like Working and drawn like it: the agent waits on work it started, not on the owner.
  waiting: { label: "Waiting", duration: STATUS_SPIN_MS.fast },
  needs_input: { label: "Needs input", duration: STATUS_SPIN_MS.slow },
  failed: { label: "Failed", duration: STATUS_SPIN_MS.slow },
  attention: { label: "Unread result", duration: STATUS_SPIN_MS.slow },
  done: { label: "Idle / done", duration: 0 },
};

export function hasStatusMark(state: StatusState): boolean {
  return STATUS_MOTION[state].duration > 0;
}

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

type StatusColors = { statusWarning: string; statusDanger: string; statusSuccess: string; foregroundMuted: string; surface0: string };

// Busy states are Morphise's working blue, fixed because Paseo themes have no blue; the theme's accent can be green and
// would read as a finished result. The text and the spinner share it so a state never shows two colours. On a light
// surface Morphise's spinner blue (#268ae0) is below the 4.5:1 text contrast floor, so text uses a darker blue there.
export function statusColor(colors: StatusColors, state: StatusState): string {
  if (state === "needs_input") return colors.statusWarning;
  if (state === "failed") return colors.statusDanger;
  if (state === "attention") return colors.statusSuccess;
  if (state === "done") return colors.foregroundMuted;
  return isDarkSurface(colors.surface0) ? WORKING_ON_DARK : WORKING_TEXT_ON_LIGHT;
}

const WORKING_ON_DARK = "#5caaf6";
const WORKING_ON_LIGHT = "#268ae0";
const WORKING_TEXT_ON_LIGHT = "#1a6fc0";

function isDarkSurface(color: string): boolean {
  const value = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value)?.[1];
  const full = hex ? (hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex.slice(0, 6)) : null;
  const rgb = full ? [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) : /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*[\d.]+\s*)?\)$/i.exec(value)?.slice(1, 4).map(Number);
  // A form this does not read (a colour name) counts as dark, as Paseo's default theme is.
  return !rgb || 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] < 128;
}

export function statusMarkColor(colors: StatusColors, state: StatusState): string {
  if (state === "loading" || state === "running" || state === "waiting") return isDarkSurface(colors.surface0) ? WORKING_ON_DARK : WORKING_ON_LIGHT;
  return statusColor(colors, state);
}
