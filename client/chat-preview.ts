import { getPaseoClient } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";

// The latest thing the bot said in a chat, as one plain line, for the sidebar row. Read from the chat's timeline when
// the row shows and kept current from its live updates; a failed read just shows no preview.
const record = (value: unknown) => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null);

// Markdown to one line of plain text, short enough for a preview.
export function plainLine(markdown: string, max = 160): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*(?:>\s*)+/gm, "")
    .replace(/^\s*(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s*)?/gm, "")
    .replace(/(\*\*|__|\*|_|~~)(\S(?:.*?\S)?)\1/g, "$2")
    .replace(/<[^>\n]+>/g, "")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// The last assistant message in timeline entries; consecutive chunks of one message are joined.
export function lastAssistantText(entries: readonly unknown[]): string | null {
  let text: string | null = null;
  let id: string | undefined;
  let separated = false;
  for (const entry of entries) {
    const item = record(record(entry)?.item);
    if (item?.type === "user_message") {
      separated = true;
      continue;
    }
    if (item?.type !== "assistant_message" || typeof item.text !== "string") continue;
    const nextId = typeof item.messageId === "string" ? item.messageId : undefined;
    if (text !== null && !separated && (nextId === undefined || nextId === id)) text += item.text;
    else text = item.text;
    id = nextId;
    separated = false;
  }
  return text;
}

type Timeline = {
  refetch(options: { direction: "tail"; limit: number }): Promise<{ entries: readonly unknown[] }>;
  subscribe(handler: (update: unknown) => void): (() => void) & { ready?: Promise<unknown> };
};

export function useChatPreview(hostId: string, agentId: string, updatedAt: string): string | null {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let timeline: Timeline;
    try {
      timeline = getPaseoClient(hostId).agents.ref(agentId).timeline as unknown as Timeline;
    } catch {
      return undefined;
    }
    const load = () =>
      void timeline.refetch({ direction: "tail", limit: 60 }).then(
        (page) => {
          if (!alive) return;
          const last = lastAssistantText(page.entries);
          setText(last ? plainLine(last) : null);
        },
        () => undefined,
      );
    load();
    return () => {
      alive = false;
    };
    // The feed's updatedAt changes after each turn, which is when the preview needs reading again.
  }, [hostId, agentId, updatedAt]);
  return text;
}
