import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { BotStore } from "./store";
import { AutomationStore } from "./automations";
import { Scheduler } from "./scheduler";

it("starts one dependent after both scheduled runs end, including across a scheduler restart", async () => {
  const root = await mkdtemp(join(tmpdir(), "botwise-after-lifecycle-"));
  try {
    const bots = new BotStore(root), store = new AutomationStore(bots);
    const bot = await bots.save({ name: "Disposable chain", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true });
    const input = { name: "Tech", prompt: "Synthetic no external actions", schedule: { kind: "weekly" as const, time: "09:00", day: 1, cron: "", timezone: "UTC" }, runIn: "workspace" as const, active: true };
    const tech = await store.create(bot.id, input, new Date("2026-12-01"));
    const problems = await store.create(bot.id, { ...input, name: "Problems" }, new Date("2026-12-01"));
    const solutions = await store.create(bot.id, { ...input, name: "Solutions", after: [tech.id, problems.id] }, new Date("2026-12-01"));
    const slot = "2026-12-07T09:00:00.000Z";
    await store.admit(bot.id, tech.id, slot, { at: slot, status: "running", outcome: "running", agentId: "tech", turnId: "t", note: null });
    await store.admit(bot.id, problems.id, slot, { at: slot, status: "running", outcome: "running", agentId: "problems", turnId: "p", note: null });
    await store.completeTurn(bot.id, tech.id, slot, "tech", "t", "succeeded", null);
    const started: string[] = [];
    const runAutomation = async (_paseo: unknown, _bot: unknown, automation: typeof tech, at: Date) => {
      const accepted = await store.admit(bot.id, automation.id, at.toISOString(), { at: "2026-12-07T09:21:00.000Z", status: "running", outcome: "running", agentId: "solutions", note: null }, automation.after ?? []);
      if (accepted.admitted) started.push(automation.id);
    };
    const deps = { listBots: async () => [bot], automations: store, runAutomation, lookAround: async () => {}, tidyUp: async () => {}, log: () => {} };
    const first = new Scheduler(deps);
    first.connect({} as never);
    await first.tick(new Date("2026-12-07T09:20:00Z"));
    first.stop();
    expect(started).toEqual([]);
    const problemsRun = (await store.list(bot.id)).find((row) => row.id === problems.id)!.runs[0];
    await store.completeTurn(bot.id, problems.id, problemsRun.at, "problems", "p", "failed", "Synthetic failure");
    const restarted = new Scheduler(deps);
    restarted.connect({} as never);
    await restarted.tick(new Date("2026-12-07T09:21:00Z"));
    await vi.waitFor(() => expect(started).toEqual([solutions.id]));
    await restarted.tick(new Date("2026-12-07T09:21:30Z"));
    restarted.stop();
    expect(started).toEqual([solutions.id]);
    expect((await store.list(bot.id)).find((row) => row.id === solutions.id)!.runs[0].slot).toBe(slot);
    expect((await bots.get(bot.id)).homeChatId).toBeNull();
  } finally { await rm(root, { recursive: true, force: true }); }
});
