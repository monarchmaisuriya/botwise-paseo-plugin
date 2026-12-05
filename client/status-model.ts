import { chatStatus, type AttentionReason, type ChatState } from "../shared/chat-state";
export type StatusState = ChatState;
export const STATUS_MOTION: Record<StatusState, { label: string; duration: number; ring: boolean }> = {
  loading: { label: "Starting", duration: 800, ring: true },
  running: { label: "Working", duration: 800, ring: true },
  needs_input: { label: "Needs input", duration: 3200, ring: true },
  failed: { label: "Failed", duration: 0, ring: true },
  attention: { label: "Unread result", duration: 3200, ring: true },
  done: { label: "Idle / done", duration: 0, ring: false },
};

export function conversationState(status: string, needsYou: "permission" | "error" | null, requiresAttention?: boolean, attentionReason?: AttentionReason): StatusState {
  return chatStatus({ status, needsYou, requiresAttention, attentionReason });
}

export function itemState(status: string): StatusState {
  if (status === "needs_you" || status === "waiting") return "needs_input";
  if (status === "working") return "running";
  return "done";
}

export function botState(enabled: boolean, conversations: readonly { status: string; needsYou: "permission" | "error" | null; archived: boolean; requiresAttention?: boolean; attentionReason?: AttentionReason }[], needsDecision: boolean, workingItem: boolean, unread: { failed: boolean } | null): StatusState {
  if (!enabled) return "done";
  const states = conversations.filter((chat) => !chat.archived).map((chat) => conversationState(chat.status, chat.needsYou, chat.requiresAttention, chat.attentionReason));
  if (needsDecision || states.includes("needs_input")) return "needs_input";
  if (states.includes("failed")) return "failed";
  if (workingItem || states.includes("running")) return "running";
  if (states.includes("loading")) return "loading";
  return unread ? unread.failed ? "failed" : "attention" : states.includes("attention") ? "attention" : "done";
}

export function outcomeState(outcome: string): StatusState {
  if (["failed", "error"].includes(outcome)) return "failed";
  if (["waiting_permission", "pending", "uncertain", "unknown", "launched"].includes(outcome)) return "needs_input";
  if (["running", "applying", "sending"].includes(outcome)) return "running";
  if (outcome === "creating") return "loading";
  return "done";
}

export function statusColor(colors: { surface0: string; statusWarning: string; statusDanger: string; statusSuccess: string; foregroundMuted: string }, state: StatusState): string {
  if (state === "needs_input") return colors.statusWarning;
  if (state === "failed") return colors.statusDanger;
  if (state === "attention") return colors.statusSuccess;
  if (state === "done") return colors.foregroundMuted;
  const hex = /^#([0-9a-f]{6})$/i.exec(colors.surface0)?.[1];
  const brightness = hex ? 0.299 * parseInt(hex.slice(0, 2), 16) + 0.587 * parseInt(hex.slice(2, 4), 16) + 0.114 * parseInt(hex.slice(4, 6), 16) : 0;
  return brightness < 128 ? "#5caaf6" : "#268ae0";
}
