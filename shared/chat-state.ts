export type ChatState = "loading" | "running" | "waiting" | "needs_input" | "failed" | "attention" | "done";
export type AttentionReason = "finished" | "error" | "permission" | null;
export type ChatStateFields = { status: string; needsYou: "permission" | "error" | null; pending?: number; requiresAttention?: boolean; attentionReason?: AttentionReason; waitingOn?: number };

// Same precedence as Morphise's chatIndicator, with Starting kept distinct and legacy feed compatibility.
export function chatStatus(chat: ChatStateFields): ChatState {
  if ((chat.pending ?? 0) > 0 || chat.needsYou === "permission" || chat.attentionReason === "permission") return "needs_input";
  if (chat.requiresAttention === undefined ? chat.needsYou === "error" || chat.status === "error" : chat.requiresAttention && chat.attentionReason === "error") return "failed";
  if (chat.status === "initializing" || chat.status === "running") return "running";
  // No turn running, but the agent waits on background work or agents it started: busy, not the owner's move.
  if ((chat.waitingOn ?? 0) > 0) return "waiting";
  if (chat.requiresAttention) return "attention";
  return "done";
}

export const CHAT_STATE_LABELS: Record<ChatState, string> = { loading: "Starting", running: "Working", waiting: "Waiting", needs_input: "Needs input", failed: "Failed", attention: "Unread result", done: "Idle / Done" };
