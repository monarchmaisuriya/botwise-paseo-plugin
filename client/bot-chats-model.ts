import type { BotChat } from "../shared/bots";

export const CHATS_SHOWN = 5;

const STATUS: Record<string, string> = { initializing: "Starting", idle: "Idle", running: "Working", error: "Stopped", closed: "Closed" };

export function chatLine(chat: BotChat): string {
  const state = chat.needsYou === "permission" ? "Needs approval" : chat.needsYou === "error" ? "Stopped with an error" : (STATUS[chat.status] ?? chat.status);
  return `${chat.botName} · ${state}${chat.source === "env" ? " · from outside" : ""}`;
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
