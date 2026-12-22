import { z } from "zod";
import type { BotChat } from "../shared/bots";
import { type BotStore, readJson } from "./store";

export const MAX_PINNED = 10;
const MAX_TITLE = 120;

const prefSchema = z.object({ title: z.string().max(MAX_TITLE).optional(), pinnedAt: z.string().optional() });
const fileSchema = z.record(z.string(), prefSchema);
export type ChatPrefsData = z.infer<typeof fileSchema>;

// The owner's own names and pins for bot chats, by agent id, in one file under the data root. Paseo keeps the chat;
// Botwise keeps how its own lists show it.
export class ChatPrefs {
  constructor(private readonly bots: BotStore, private readonly path: string) {}

  read(): Promise<ChatPrefsData> { return readJson(this.path, fileSchema, {}); }

  private change(apply: (data: ChatPrefsData) => void): Promise<void> {
    return this.bots.serialize(async () => {
      const data = await this.read();
      apply(data);
      for (const [id, pref] of Object.entries(data)) if (!pref.title && !pref.pinnedAt) delete data[id];
      await this.bots.writeAtomic(this.path, `${JSON.stringify(fileSchema.parse(data), null, 2)}\n`);
    });
  }

  async rename(agentId: string, title: string): Promise<void> {
    const name = title.trim();
    if (name.length > MAX_TITLE) throw new Error(`Chat names are at most ${MAX_TITLE} characters.`);
    await this.change((data) => { data[agentId] = { ...data[agentId], title: name || undefined }; });
  }

  async pin(agentId: string, pinned: boolean, now = new Date()): Promise<void> {
    // Counted inside the write, so two pins at once cannot pass the limit.
    await this.change((data) => {
      if (pinned && Object.entries(data).filter(([id, pref]) => pref.pinnedAt && id !== agentId).length >= MAX_PINNED) throw new Error(`At most ${MAX_PINNED} chats can be pinned. Unpin one first.`);
      data[agentId] = { ...data[agentId], pinnedAt: pinned ? (data[agentId]?.pinnedAt ?? now.toISOString()) : undefined };
    });
  }

  // Drops names and pins for chats no longer listed (archived or deleted).
  forget(live: ReadonlySet<string>): Promise<void> {
    return this.change((data) => { for (const id of Object.keys(data)) if (!live.has(id)) delete data[id]; });
  }
}

// The key a row's name and pin are kept under: the automation for a row of automation runs, else the chat.
export function prefKey(chat: Pick<BotChat, "agentId" | "automationId">): string {
  return chat.automationId ? `automation:${chat.automationId}` : chat.agentId;
}

// The owner's names and pins on chats. Ordering is selectChats's job.
export function applyChatPrefs(chats: readonly BotChat[], prefs: ChatPrefsData): BotChat[] {
  return chats.map((chat) => { const pref = prefs[prefKey(chat)]; return { ...chat, title: pref?.title ?? chat.title, pinned: Boolean(pref?.pinnedAt), pinnedAt: pref?.pinnedAt ?? null }; });
}

// Pinned chats, newest pin first; ties keep a fixed order by chat id.
export function byPin(a: Pick<BotChat, "pinnedAt" | "agentId">, b: Pick<BotChat, "pinnedAt" | "agentId">): number {
  return (b.pinnedAt ?? "").localeCompare(a.pinnedAt ?? "") || a.agentId.localeCompare(b.agentId);
}
