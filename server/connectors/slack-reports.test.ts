import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Bot } from "../../shared/bots";
import { AutomationStore } from "../automations";
import { ItemStore } from "../items";
import { BotStore } from "../store";
import { reportText } from "./slack-reports";

const now = Date.parse("2026-12-28T09:00:00Z");
const input = { name: "Scout", purpose: "Synthetic test", provider: "claude", model: "test", modeId: null, enabled: true };
let root: string;
let bots: BotStore;
let items: ItemStore;
let automations: AutomationStore;
let bot: Bot;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "botwise-reports-"));
  bots = new BotStore(root);
  items = new ItemStore(bots);
  automations = new AutomationStore(bots);
  bot = await bots.save(input);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("lists only open item numbers for the selected bot, without forwarding free text", async () => {
  const other = await bots.save({ ...input, name: "Other" });
  await items.add(other.id, { title: "Private", chatId: null, status: "working" });
  await items.add(bot.id, { title: "Private", chatId: null });
  await items.set(bot.id, 1, { status: "done" }, "owner");
  await items.add(bot.id, { title: "Private <!channel>", chatId: null });
  await items.set(bot.id, 2, { asks: [{ text: "Private", options: [], recommended: null }] }, "bot");
  const text = await reportText(bot, items, {} as never, "pending", now, automations);
  expect(text).toContain("1 open");
  expect(text).toContain("Needs you (1) #2");
  expect(text).not.toMatch(/#1|Private|<!channel>/);
});

it("uses the previous 24 hours of completions and keeps older blockers in the standup", async () => {
  const before = new Date("2026-12-27T08:59:59Z");
  await items.add(bot.id, { title: "Old", chatId: null }, before);
  await items.set(bot.id, 1, { status: "done" }, "owner", before);
  await items.comment(bot.id, 1, "Recent comment", "owner", new Date(now));
  await items.add(bot.id, { title: "New", chatId: null }, before);
  await items.set(bot.id, 2, { status: "done" }, "owner", new Date(now));
  await items.add(bot.id, { title: "Blocked", chatId: null }, before);
  await items.set(bot.id, 3, { status: "waiting", wait: "Private" }, "owner", before);
  const text = await reportText(bot, items, {} as never, "standup", now, automations);
  expect(text).toContain("Done in 24 hours (1) #2");
  expect(text).toContain("Waiting (1) #3");
  expect(text).not.toMatch(/Private|#1/);
});

const weekly = { name: "Weekly Build Update", prompt: "Private", schedule: { kind: "weekly" as const, time: "09:00", day: 1, cron: "" }, runIn: "workspace" as const, active: true };
it("counts retained runs by outcome, excluding old, future and unrelated records without inferring build success", async () => {
  const other = await bots.save({ ...input, name: "Other" });
  const foreign = await automations.create(other.id, weekly);
  const own = await automations.create(bot.id, weekly);
  const run = { at: "2026-12-27T08:00:00Z", status: "failed" as const, agentId: null, note: "Private" };
  await automations.record(other.id, foreign.id, run);
  await automations.record(bot.id, own.id, run);
  await automations.record(bot.id, own.id, { ...run, at: "2026-12-21T09:00:00Z" });
  await automations.record(bot.id, own.id, { ...run, at: "2026-12-28T09:00:01Z" });
  await automations.record(bot.id, own.id, { ...run, at: "2026-12-22T09:00:00Z", outcome: "unknown" });
  await automations.record(bot.id, own.id, { ...run, at: "2026-12-23T09:00:00Z", status: "succeeded", outcome: "launched" });
  await automations.record(bot.id, own.id, { ...run, at: "2026-12-24T09:00:00Z", status: "succeeded", outcome: "succeeded" });
  const text = await reportText(bot, items, {} as never, "weekly", now, automations);
  expect(text).toContain("4 retained automation runs");
  expect(text).toContain("1 succeeded, 1 failed, 1 unknown");
  expect(text).toContain("1 launched");
  expect(text).toContain("Build result unknown");
  expect(text).not.toContain("Private");
});

it("quotes only the build status from the matching automation turn and no raw output", async () => {
  const own = await automations.create(bot.id, weekly);
  const at = "2026-12-27T08:00:00Z";
  await automations.record(bot.id, own.id, { at, status: "succeeded", outcome: "succeeded", agentId: "child", turnId: "exact", note: null });
  const metadata = { botwise: { botId: bot.id, automation: own.id, automationRunAt: at } };
  const paseo = { agents: { ref: () => ({
    refresh: async () => ({ agent: { id: "child", metadata } }),
    timeline: { refetch: async () => ({ entries: [
      { turnId: "exact", item: { type: "assistant_message", text: "Build: failed\nPrivate <!channel>" } },
      { turnId: "other", item: { type: "assistant_message", text: "Build: passed" } },
    ] }) },
  }) } };
  const text = await reportText(bot, items, paseo as never, "weekly", now, automations);
  expect(text).toContain("Latest build report says failed");
  expect(text).not.toMatch(/passed|Private|<!channel>/);
});

it.each([undefined, "other"])("leaves the build unknown if agent ownership is unproven (%o)", async (botId) => {
  const own = await automations.create(bot.id, weekly);
  await automations.record(bot.id, own.id, { at: "2026-12-27T08:00:00Z", status: "succeeded", outcome: "succeeded", agentId: "child", turnId: "exact", note: null });
  const metadata = botId ? { botwise: { botId, automation: own.id, automationRunAt: "2026-12-27T08:00:00Z" } } : undefined;
  const paseo = { agents: { ref: () => ({ refresh: async () => ({ agent: { id: "child", metadata } }) }) } };
  const text = await reportText(bot, items, paseo as never, "weekly", now, automations);
  expect(text).toContain("Build result unknown");
});
