import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ItemStore } from "../items";
import { BotStore } from "../store";
import { checkQuestions, type MonitorContext, observeChannel } from "./slack-monitor";
import { Vault } from "./vault";

let root: string;
let ctx: MonitorContext;
const now = Date.now();
const message = { type: "message", channel: "C1", user: "U2", ts: "100.000001" };
const pin = { type: "reaction_added", user: "U1", reaction: "pushpin", item: { type: "message", channel: "C1", ts: "100.000001" } };
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "bots-monitor-"));
  const bots = new BotStore(root);
  const scout = await bots.save({ name: "Scout", purpose: "Triage", provider: "claude", model: "opus", modeId: null, cwd: "/tmp", enabled: true });
  const bot = await bots.patch(scout.id, { connectors: { slack: { on: true, handle: "scout", channels: ["C1", "C2"] } } });
  const vault = new Vault(join(root, "connectors"));
  await vault.setCredentials("slack", { teamId: "T1", botToken: "dummy", appToken: "dummy", ownerId: "U1", botUserId: "UBOT", botName: "Scout" });
  const generation = (await vault.credentials()).generations!.slack;
  const settings = await vault.updateSubscription(generation, bot.id, (row) => {
    row.channels = ["C1", "C3"];
    return row;
  });
  ctx = { bot, settings, items: new ItemStore(bots), vault, ownerId: "U1", botToken: "dummy", fetcher: vi.fn<typeof fetch>(), dm: vi.fn(async () => undefined), assertCurrent: async () => {} };
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("sends private alerts once per matching event without copying channel text", async () => {
  const incident = { ...message, text: "SEV-1 incident private details" };
  await Promise.all([observeChannel(ctx, incident, "E1", now), observeChannel(ctx, incident, "E1", now)]);
  await observeChannel(ctx, { ...message, ts: "101.000000", text: "Action item: private details" }, "E2", now);
  await observeChannel(ctx, { ...message, text: "!scout start claude incident" }, "E3", now);
  expect(ctx.dm).toHaveBeenCalledTimes(2);
  expect(ctx.dm).toHaveBeenNthCalledWith(1, "Scout · Incident in C1 at 100.000001");
  expect(ctx.dm).toHaveBeenNthCalledWith(2, "Scout · Action item in C1 at 101.000000");
  expect(JSON.stringify(await ctx.vault.state())).not.toContain("private details");
});

it("alerts once at 30 minutes for an unanswered root, even when replies arrive out of order", async () => {
  const question = { ...message, text: "Can you help?" };
  await observeChannel(ctx, question, "E1", now);
  await observeChannel(ctx, { ...question, ts: "101.1" }, "E2", now);
  await observeChannel(ctx, { ...message, text: "yes", ts: "102.1", thread_ts: "101.1" }, "E3", now);
  await observeChannel(ctx, { ...message, text: "yes", ts: "104.1", thread_ts: "103.1" }, "E4", now);
  await observeChannel(ctx, { ...question, ts: "103.1" }, "E5", now);
  await checkQuestions(ctx, now + 1_799_999);
  expect(ctx.dm).not.toHaveBeenCalled();
  await Promise.all([checkQuestions(ctx, now + 1_800_000), checkQuestions(ctx, now + 1_800_000)]);
  expect(ctx.dm).toHaveBeenCalledTimes(1);
  expect(ctx.dm).toHaveBeenCalledWith("Scout · Unanswered question in C1 at 100.000001");
  expect((await ctx.vault.state()).subscriptions[0].questions).toEqual([]);
});

it("turns only an owner pushpin in a permitted and monitored channel into one linked planned task", async () => {
  const permalink = "https://example.slack.com/archives/C1/p100000001";
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true, type: "message", channel: "C1", message: { ts: message.ts, text: "Review changes\n" + "a".repeat(300), permalink } }));
  ctx.fetcher = fetcher;
  await observeChannel(ctx, { ...pin, user: "U2" }, "E1", now);
  await observeChannel(ctx, { ...pin, item: { ...pin.item, channel: "C2" } }, "E2", now);
  await observeChannel(ctx, { ...pin, item: { ...pin.item, channel: "C3" } }, "E3", now);
  await observeChannel(ctx, { ...pin, reaction: "eyes" }, "E4", now);
  expect(fetcher).not.toHaveBeenCalled();
  await Promise.all([observeChannel(ctx, pin, "E5", now), observeChannel(ctx, pin, "E5", now)]);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith("https://slack.com/api/reactions.get?channel=C1&timestamp=100.000001", expect.objectContaining({ redirect: "error", signal: expect.any(AbortSignal) }));
  const items = await ctx.items.list(ctx.bot.id);
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ status: "planned", chatId: null, links: [{ kind: "url", ref: permalink }] });
  expect(items[0].title).toMatch(/^Review changes a+/);
  expect(items[0].title.length).toBeLessThanOrEqual(200);
  expect(ctx.dm).toHaveBeenCalledWith("Scout · Created task #1 from C1");
});

it.each(["thread_broadcast", "file_share"])("treats a %s reply as an answer", async (subtype) => {
  await observeChannel(ctx, { ...message, text: "Any update?" }, "E1", now);
  await observeChannel(ctx, { ...message, subtype, ts: "103.1", thread_ts: message.ts }, "E2", now);
  await checkQuestions(ctx, now + 1_800_000);
  expect(ctx.dm).not.toHaveBeenCalled();
});
