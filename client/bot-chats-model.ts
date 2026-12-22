import type { BotChat } from "../shared/bots";
import { chatStatus, CHAT_STATE_LABELS } from "../shared/chat-state";

// The chat's own name. Botwise titles chats "<bot> · Home Chat" or "<bot> · #eng"; the bot is already on the row, so
// that prefix is dropped.
export function chatTitle(chat: BotChat): string {
  const title = (chat.title ?? "").trim();
  for (const separator of [" · ", ": ", " - "]) {
    const prefix = `${chat.botName}${separator}`;
    if (title.toLowerCase().startsWith(prefix.toLowerCase()) && title.length > prefix.length) return title.slice(prefix.length);
  }
  return title || "New chat";
}

export type ChatTone = "warning" | "danger" | "active" | "muted";

export function inactiveChat(chat: Pick<BotChat, "status" | "needsYou" | "requiresAttention" | "attentionReason">, attention = false): boolean {
  return !attention && chatStatus(chat) === "done";
}

// The row's second line: the bot, then only a state worth reading. An idle chat says nothing about its state.
export function chatState(chat: BotChat): { text: string; tone: ChatTone } {
  const from = chat.source === "env" ? " · from outside" : "";
  const state = chatStatus(chat);
  const tone = state === "needs_input" ? "warning" : state === "failed" ? "danger" : state === "done" ? "muted" : "active";
  return { text: `${chat.botName} · ${CHAT_STATE_LABELS[state]}${from}`, tone };
}

// The Bots heading's counts. A chat waiting on work it started is busy, so it counts as working, never as waiting for you.
export function headerCounts(chats: readonly BotChat[]): { needsYou: number; failed: number; unread: number; working: number } {
  const states = chats.map(chatStatus);
  const count = (...wanted: string[]) => states.filter((state) => wanted.includes(state)).length;
  return { needsYou: count("needs_input"), failed: count("failed"), unread: count("attention"), working: count("running", "loading", "waiting") };
}

// The row's age, short enough for the sidebar: now, 5m, 3h, 2d, 4w.
export function shortAge(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (Number.isNaN(minutes)) return "";
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days}d` : `${Math.floor(days / 7)}w`;
}

const PROVIDERS: Record<string, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode", copilot: "Copilot", gemini: "Gemini" };

export function providerName(provider: string): string {
  const id = provider.split("/")[0] ?? "";
  return PROVIDERS[id] ?? (id ? id[0].toUpperCase() + id.slice(1) : "");
}

// "claude-opus-5" -> "Opus 5"; other ids are shown as given.
export function modelName(model: string | null): string {
  if (!model) return "";
  const claude = /^claude-([a-z]+)-(\d+(?:[-.]\d+)?)/.exec(model);
  if (claude) return `${claude[1][0].toUpperCase()}${claude[1].slice(1)} ${claude[2].replace("-", ".")}`;
  return model;
}

export type RowPlace = { branch: string | null; workspace: string | null; project: string | null; additions: number; deletions: number };

// What the row cannot show in full, for its hover card: the whole title, then one fact per line, with nothing repeated
// (a workspace named like its project is said once). No usage hint: clicking a row is obvious, and the menu has a button.
export function chatTooltip(chat: BotChat, place: RowPlace | null, preview: string | null, now = Date.now()): string {
  const state = chatState(chat);
  const age = shortAge(chat.updatedAt, now);
  const runtime = [providerName(chat.provider), modelName(chat.model)].filter(Boolean).join(" · ");
  const where = place ? [...new Set([place.project, place.branch ?? place.workspace].filter((part): part is string => Boolean(part)))].join(" · ") : "";
  return [
    chatTitle(chat),
    chat.automationId ? `${chat.runs} ${chat.runs === 1 ? "run" : "runs"}, one tab each` : "",
    `${state.text} · ${age === "now" ? "updated just now" : `updated ${age} ago`}`,
    chat.pending > 1 ? `${chat.pending} requests waiting for your approval` : "",
    runtime,
    where,
    place && (place.additions || place.deletions) ? `+${place.additions} −${place.deletions} lines changed` : "",
    preview ? `“${preview.length > 110 ? `${preview.slice(0, 109).trimEnd()}…` : preview}”` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export type ChatMenuAction = { id: string; icon: string; label: string; hint: string; danger?: boolean; run(): void | Promise<void> };

// The row menu's actions, in the order they show. Opening the bot and its chats come first; archiving last.
// A row for an automation's runs opens its workspace (every run is a tab there) and lists the workspaces of earlier
// runs; it has no Archive, because archiving the one run it shows would leave the row as it was.
export function chatMenuActions(chat: BotChat, deps: { openChat(): void; openAgent?(agentId: string): void; openScreen(input: { screenId: string; params?: Record<string, string> }): void; copy(text: string, what: string): void; archive(): Promise<void>; pin?(pinned: boolean): Promise<void>; rename?(): void }): ChatMenuAction[] {
  const runs = Boolean(chat.automationId);
  return [
    runs ? { id: "open", icon: "MessageSquare", label: "Open runs", hint: "Open this automation's workspace; each run is a tab", run: deps.openChat } : { id: "open", icon: "MessageSquare", label: "Open chat", hint: "Open this chat in its workspace", run: deps.openChat },
    ...(runs && deps.openAgent ? chat.olderWorkspaces.map((older) => ({ id: `older:${older.workspaceId}`, icon: "History", label: `Older runs: ${older.title ?? older.workspaceId}`, hint: "Open a workspace that holds earlier runs of this automation", run: () => deps.openAgent!(older.agentId) })) : []),
    ...(deps.pin ? [{ id: "pin", icon: chat.pinned ? "PinOff" : "Pin", label: chat.pinned ? "Unpin chat" : "Pin chat", hint: chat.pinned ? "Let this chat move with the others again" : "Keep this chat at the top of the list", run: () => deps.pin!(!chat.pinned) }] : []),
    ...(deps.rename ? [{ id: "rename", icon: "Pencil", label: "Rename chat", hint: "Give this chat your own name in Botwise", run: deps.rename }] : []),
    { id: "bot", icon: "Bot", label: `Open ${chat.botName}`, hint: `Open ${chat.botName}'s page: items, automations and settings`, run: () => deps.openScreen({ screenId: "bot", params: { botId: chat.botId } }) },
    { id: "chats", icon: "MessagesSquare", label: `All ${chat.botName} chats`, hint: `Every chat ${chat.botName} has had`, run: () => deps.openScreen({ screenId: "bot", params: { botId: chat.botId, tab: "chats" } }) },
    { id: "settings", icon: "Settings", label: "Bot settings", hint: `${chat.botName}'s workers, notifications, who can ask and more`, run: () => deps.openScreen({ screenId: "bot", params: { botId: chat.botId, tab: "settings" } }) },
    { id: "copy", icon: "Copy", label: "Copy chat ID", hint: "Copy this chat's ID, for the paseo CLI or a bug report", run: () => deps.copy(chat.agentId, "Chat ID") },
    ...(runs ? [] : [{ id: "archive", icon: "Archive", label: "Archive chat", hint: "Remove this chat from the list; it stays in History", danger: true, run: deps.archive }]),
  ];
}
