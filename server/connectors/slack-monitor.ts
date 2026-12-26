import { z } from "zod";
import { MAX_TITLE_CHARS } from "../../shared/items";
import type { Bot } from "../../shared/bots";
import type { ItemStore } from "../items";
import type { Subscription, Vault } from "./vault";

export type MonitorContext = {
  bot: Bot;
  settings: Subscription;
  vault: Vault;
  items: ItemStore;
  ownerId: string;
  botToken: string;
  fetcher: typeof fetch;
  dm: (text: string) => Promise<unknown>;
  assertCurrent: () => Promise<void>;
};

const timestamp = z.string().regex(/^\d{1,12}\.\d{1,6}$/);
const location = z.object({ channel: z.string().regex(/^[CG][A-Z0-9]{1,39}$/), ts: timestamp });
const message = location.extend({ type: z.literal("message"), thread_ts: timestamp.optional(), text: z.string().default("") });

const pin = location.extend({ type: z.literal("message") }).transform((item) => ({ ...item, text: "", thread_ts: undefined }));

async function createTask(ctx: MonitorContext, channel: string, ts: string, now: number) {
  const response = await ctx.fetcher(`https://slack.com/api/reactions.get?channel=${channel}&timestamp=${ts}`, {
    headers: { Authorization: `Bearer ${ctx.botToken}` }, redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Slack reaction lookup failed (${response.status}).`);
  const result = z.object({
    ok: z.literal(true), type: z.literal("message"), channel: z.literal(channel),
    message: z.object({ ts: z.literal(ts), text: z.string(), permalink: z.string().max(2048).url() }),
  }).safeParse(await response.json());
  if (!result.success) throw new Error("Slack did not return the pinned message.");
  const { text, permalink } = result.data.message;
  const link = new URL(permalink);
  if (link.protocol !== "https:" || !link.hostname.endsWith(".slack.com") || link.username || link.password || link.port || link.pathname !== `/archives/${channel}/p${ts.replace(".", "")}`) {
    throw new Error("Slack returned an invalid message link.");
  }
  await ctx.assertCurrent();
  const { generation, botId } = ctx.settings;
  if (!(await ctx.vault.state()).subscriptions.some((row) => row.generation === generation && row.botId === botId && row.channels.includes(channel))) return;
  const title = text.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_CHARS) || "Pinned Slack message";
  const item = await ctx.items.add(botId, { title, chatId: null, links: [{ kind: "url", ref: permalink, title: "Slack message" }] }, new Date(now));
  await ctx.dm(`${ctx.bot.name} · Created task #${item.number} from ${channel}`);
}

function allowed(ctx: MonitorContext, channel: string) {
  const slack = ctx.bot.connectors.slack;
  return ctx.bot.enabled && slack?.on && ctx.bot.id === ctx.settings.botId && ctx.settings.channels.includes(channel)
    && (!slack.channels.length || slack.channels.some((id) => id.toUpperCase() === channel));
}

export async function observeChannel(ctx: MonitorContext, event: Record<string, unknown>, eventId: string, now: number): Promise<void> {
  if (!eventId.trim() || eventId.length > 128 || event.bot_id || !event.user) return;
  if (event.subtype && event.subtype !== "file_share" && event.subtype !== "thread_broadcast") return;
  const pinned = event.type === "reaction_added" && event.reaction === "pushpin" && event.user === ctx.ownerId;
  const parsed = pinned ? pin.safeParse(event.item) : message.safeParse(event);
  if (!parsed.success) return;
  const { channel, ts } = parsed.data;
  if (!allowed(ctx, channel)) return;
  const text = parsed.data.text.slice(0, 8_000).trim();
  if (/^![a-z0-9-]+\s+(?:start|redirect|stop|resume|pr|monitor|report|notify|follow|unfollow|agents|help)\b/i.test(text)) return;
  const incident = /\b(incident|outage|sev[ -]?[0-4]|p[01])\b/i.test(text);
  const action = /\b(todo|action item|follow[ -]?up)\b/i.test(text);
  const reply = parsed.data.thread_ts && parsed.data.thread_ts !== ts ? parsed.data.thread_ts : null;
  const question = text.endsWith("?");
  if (!pinned && !incident && !action && !reply && !question) return;
  const { generation, botId } = ctx.settings;
  const prefix = `monitor:${generation}:${botId}:`;
  await ctx.assertCurrent();
  const claimed = await ctx.vault.updateState((state) => {
    const settings = state.subscriptions.find((row) => row.generation === generation && row.botId === botId);
    const key = `monitor:${generation}:event:${eventId}`;
    if (!settings?.channels.includes(channel) || state.slackSeen[key]) return false;
    state.slackSeen[key] = new Date(now).toISOString();
    if (pinned) return true;
    const thread = prefix + "answered:" + channel + ":" + (reply ?? ts);
    if (reply) {
      state.slackSeen[thread] = state.slackSeen[key];
      settings.questions = settings.questions.filter((row) => row.channel !== channel || row.ts !== reply);
    } else if (question && !state.slackSeen[thread] && !settings.questions.some((row) => row.channel === channel && row.ts === ts)) {
      settings.questions.unshift({ channel, ts, due: now + 30 * 60_000 });
      settings.questions = settings.questions.slice(0, 100);
    }
    return incident || action;
  });
  if (!claimed) return;
  await ctx.assertCurrent();
  if (pinned) return createTask(ctx, channel, ts, now);
  await ctx.dm(`${ctx.bot.name} · ${incident ? "Incident" : "Action item"} in ${channel} at ${ts}`);
}

export async function checkQuestions(ctx: MonitorContext, now: number): Promise<void> {
  const { generation, botId } = ctx.settings;
  await ctx.assertCurrent();
  const due = await ctx.vault.updateState((state) => {
    const settings = state.subscriptions.find((row) => row.generation === generation && row.botId === botId);
    if (!settings) return [];
    const pending = settings.questions.filter((row) => allowed(ctx, row.channel) && settings.channels.includes(row.channel));
    const ready = pending.filter((row) => row.due <= now).slice(-8);
    settings.questions = pending.filter((row) => !ready.includes(row));
    return ready;
  });
  if (!due.length) return;
  await ctx.assertCurrent();
  await ctx.dm(due.map((row) => `${ctx.bot.name} · Unanswered question in ${row.channel} at ${row.ts}`).join("\n"));
}
