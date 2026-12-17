import { join } from "node:path";
import { z } from "zod";
import { type Bot, FOLLOW_UP_STOP_AFTER, LOOK_AROUND_EVERY } from "../shared/bots";
import { type Item, MAX_ASK_CHARS } from "../shared/items";
import { ItemStore } from "./items";
import { type BotStore, readJson } from "./store";

const GRACE_MS = 30 * 60_000;
const MAX_LISTED = 20;
const MAX_MESSAGE_CHARS = 4_000;
const MAX_LEDGER = 50;

// The follow-up slot due now, or null: the newest preset hour at or before now that is later than the last pass and
// within the grace period. Same hours as look around.
export function followUpDue(bot: Bot, now: Date): Date | null {
  if (!bot.enabled || !bot.followUp.on) return null;
  if (bot.followUp.weekdaysOnly && (now.getDay() === 0 || now.getDay() === 6)) return null;
  const last = bot.lastFollowUpAt ? Date.parse(bot.lastFollowUpAt) : 0;
  for (const hour of [...LOOK_AROUND_EVERY[bot.followUp.every]].reverse()) {
    const slot = new Date(now);
    slot.setHours(hour, 0, 0, 0);
    if (slot.getTime() > now.getTime()) continue;
    if (now.getTime() - slot.getTime() > GRACE_MS) return null;
    return slot.getTime() > last ? slot : null;
  }
  return null;
}

export const followUpEntrySchema = z.object({
  at: z.string(),
  slot: z.string(),
  result: z.enum(["sent", "nothing", "skipped-permission", "skipped-paused", "failed", "uncertain"]),
  items: z.array(z.number().int().positive()),
  escalated: z.array(z.number().int().positive()),
  note: z.string().nullable(),
});
export type FollowUpEntry = z.infer<typeof followUpEntrySchema>;

// followups.json beside a bot's other files: newest first, at most MAX_LEDGER entries.
export class FollowUpLedger {
  constructor(private readonly bots: BotStore) {}
  private path(botId: string): string { return join(this.bots.dir(botId), "followups.json"); }
  list(botId: string): Promise<FollowUpEntry[]> { return readJson(this.path(botId), z.array(followUpEntrySchema), []); }
  record(botId: string, entry: FollowUpEntry): Promise<void> {
    return this.bots.serialize(async () => {
      const rows = [followUpEntrySchema.parse(entry), ...(await this.list(botId))].slice(0, MAX_LEDGER);
      await this.bots.writeAtomic(this.path(botId), `${JSON.stringify(rows, null, 2)}\n`);
    });
  }
}

export type FollowUpHost = {
  homeChat(bot: Bot): Promise<string>;
  pendingPermissions(agentId: string): Promise<number>;
  send(agentId: string, text: string, messageId: string): Promise<void>;
};

// Progress is a status change, a link or anything the owner did. A bot comment alone is not, so "still waiting"
// notes cannot keep an item away from the owner.
function lastProgressId(item: Item): string | null {
  return item.events.filter((event) => event.kind === "status" || event.kind === "linked" || event.kind === "made" || event.by === "owner").at(-1)?.id ?? null;
}

function line(item: Item, stale: Set<number>, now: number): string {
  const days = Math.floor((now - Date.parse(item.updatedAt)) / 86_400_000);
  const why = item.status === "waiting" ? `Waiting: ${item.wait ?? "no note"}` : item.status === "planned" ? "Planned" : `Stale for ${days} days`;
  return `#${item.number} ${item.title} (${why})${stale.has(item.number) && item.status !== "working" ? `, quiet for ${days} days` : ""}`;
}

export async function runFollowUp(bots: BotStore, items: ItemStore, ledger: FollowUpLedger, host: FollowUpHost, botId: string, slot: Date): Promise<FollowUpEntry> {
  const now = new Date();
  await bots.mark(botId, { lastFollowUpAt: now.toISOString() });
  const done = async (entry: Omit<FollowUpEntry, "at" | "slot">) => {
    const row = { at: now.toISOString(), slot: slot.toISOString(), ...entry };
    await ledger.record(botId, row);
    console.log(`botwise: follow-up ${botId} -> ${row.result}${row.items.length ? ` (${row.items.length} items)` : ""}${row.note ? `: ${row.note}` : ""}`);
    return row;
  };
  const bot = await bots.get(botId);
  if (!bot.enabled) return done({ result: "skipped-paused", items: [], escalated: [], note: null });
  const list = await items.list(botId);
  const stale = ItemStore.stale(list, bot.itemsStaleDays, now.getTime());
  const scope = list.filter((item) => item.status === "waiting" || item.status === "planned" || (item.status === "working" && stale.has(item.number)))
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  if (!scope.length) return done({ result: "nothing", items: [], escalated: [], note: null });

  const homeId = await host.homeChat(bot);
  if (await host.pendingPermissions(homeId)) return done({ result: "skipped-permission", items: [], escalated: [], note: "Home Chat is waiting on your approval." });

  const escalated = await items.followUpPass(botId, scope.map((item) => item.number), (item) => {
    const progress = lastProgressId(item);
    const passes = item.followUps && item.followUps.lastEventId === progress ? item.followUps.passes : 0;
    if (passes >= FOLLOW_UP_STOP_AFTER) return { ask: `No progress after ${FOLLOW_UP_STOP_AFTER} follow-ups. Keep waiting on this?`.slice(0, MAX_ASK_CHARS) };
    item.followUps = { passes: passes + 1, lastPassAt: now.toISOString(), lastEventId: progress };
    return null;
  }, now);
  const listed = scope.filter((item) => !escalated.includes(item.number));
  if (!listed.length) return done({ result: "nothing", items: [], escalated, note: null });

  const shown = listed.slice(0, MAX_LISTED);
  const text = [
    `[Botwise follow-up: your open items below. For each, check what it waits on, then move it, link what you found, or set Needs you. Items with no progress after ${FOLLOW_UP_STOP_AFTER} follow-ups go to your owner; a comment alone is not progress.]`,
    ...shown.map((item) => line(item, stale, now.getTime())),
    ...(listed.length > shown.length ? [`and ${listed.length - shown.length} more`] : []),
  ].join("\n").slice(0, MAX_MESSAGE_CHARS);
  let sending = false;
  try {
    await bots.serialize(async () => {
      if (!(await bots.get(botId)).enabled) throw new Error("Bot paused; follow-up not sent.");
      sending = true;
      await host.send(homeId, text, `botwise-followup:${botId}:${slot.toISOString()}`);
    });
  } catch (error) {
    const note = error instanceof Error ? error.message : String(error);
    return done({ result: sending ? "uncertain" : "failed", items: listed.map((item) => item.number), escalated, note });
  }
  return done({ result: "sent", items: listed.map((item) => item.number), escalated, note: null });
}
