import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Automation, type AutomationRun, automationSchema } from "../shared/items";
import { afterDue, AutomationStore } from "./automations";
import { BotStore } from "./store";

const base = "2026-11-30T10:00:00.000Z";
const monday = "2026-12-07T09:00:00.000Z";
const later = "2026-12-07T10:00:00.000Z";
const input = { name: "Report", prompt: "Synthetic report", schedule: { kind: "weekly" as const, time: "09:00", day: 1, cron: "", timezone: "UTC" }, runIn: "week" as const, active: true };
const attempt = (): AutomationRun => ({ at: later, status: "running", agentId: "synthetic", note: null });
const ended = (slot: string = monday): AutomationRun => ({ at: slot, slot, trigger: "scheduled", phase: "ended", status: "succeeded", outcome: "succeeded", agentId: null, note: null });
const row = (id: string, fields: Partial<Automation> = {}): Automation => ({ ...input, id, createdAt: base, lastSlot: base, runs: [], runtime: null, ...fields });

describe("Run after storage", () => {
  let root: string, botId: string, store: AutomationStore, bots: BotStore;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "botwise-after-"));
    bots = new BotStore(root);
    botId = (await bots.save({ name: "Synthetic", purpose: "Test", provider: "claude", model: "test", modeId: null, enabled: true })).id;
    store = new AutomationStore(bots);
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("refuses an unknown prerequisite without changing stored bytes", async () => {
    const dependent = await store.create(botId, input, new Date(base));
    const path = join(bots.dir(botId), "automations.json");
    const before = await readFile(path, "utf8");
    await expect(store.update(botId, dependent.id, { after: ["missing"] })).rejects.toThrow(/not an automation of this bot/);
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it("revalidates a stale dependency slot before admitting any run", async () => {
    const prerequisite = await store.create(botId, input, new Date(base));
    const dependent = await store.create(botId, { ...input, after: [prerequisite.id] }, new Date(base));
    await store.record(botId, prerequisite.id, ended());
    await store.update(botId, prerequisite.id, { active: false });
    const path = join(bots.dir(botId), "automations.json");
    const before = await readFile(path, "utf8");
    expect((await store.admit(botId, dependent.id, monday, attempt())).admitted).toBe(false);
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it.each([
    ["self", "itself"], ["duplicate", "duplicates"], ["limit", "at most 5"], ["home", "Home Chat"], ["cycle", "loop"],
  ])("rejects %s edges without changing stored bytes", async (kind, message) => {
    const first = await store.create(botId, { ...input, name: "First" }, new Date(base));
    const second = await store.create(botId, { ...input, name: "Second", after: [first.id] }, new Date(base));
    const home = await store.create(botId, { ...input, runIn: "home" }, new Date(base));
    const choices: Record<string, string[]> = { self: [first.id], duplicate: [second.id, second.id], limit: ["1", "2", "3", "4", "5", "6"], home: [home.id], cycle: [second.id] };
    const path = join(bots.dir(botId), "automations.json");
    const before = await readFile(path, "utf8");
    await expect(store.update(botId, first.id, { after: choices[kind] })).rejects.toThrow(message);
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it.each(["remove", "reviewed", "home-update", "home-reviewed"])("protects referenced prerequisites on %s", async (action) => {
    const first = await store.create(botId, input, new Date(base));
    await store.create(botId, { ...input, name: "Dependent", after: [first.id] }, new Date(base));
    const path = join(bots.dir(botId), "automations.json");
    const before = await readFile(path, "utf8");
    const operations: Record<string, () => Promise<unknown>> = {
      remove: () => store.remove(botId, first.id),
      reviewed: () => store.reviewed(botId, first.id, JSON.stringify(first), "delete"),
      "home-update": () => store.update(botId, first.id, { runIn: "home" }),
      "home-reviewed": () => store.reviewed(botId, first.id, JSON.stringify(first), "update", { runIn: "home" }),
    };
    await expect(operations[action]()).rejects.toThrow(/Dependent.*run after/);
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it("preserves owner dependencies on a reviewed bot proposal without after", async () => {
    const first = await store.create(botId, input, new Date(base));
    const dependent = await store.create(botId, { ...input, after: [first.id] }, new Date(base));
    await store.reviewed(botId, dependent.id, JSON.stringify(dependent), "update", { name: "Renamed" });
    expect((await store.list(botId))[1].after).toEqual([first.id]);
  });

  it("rejects another bot's prerequisite without changing stored bytes", async () => {
    const outsider = (await bots.save({ name: "Outsider", purpose: "Test", provider: "claude", model: "test", modeId: null, enabled: true })).id;
    const other = await store.create(outsider, input, new Date(base));
    await store.create(botId, input, new Date(base));
    const path = join(bots.dir(botId), "automations.json");
    const before = await readFile(path, "utf8");
    await expect(store.create(botId, { ...input, after: [other.id] }, new Date(base))).rejects.toThrow(/not an automation of this bot/);
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it("serializes opposing graph updates so only one edge can be saved", async () => {
    const first = await store.create(botId, input, new Date(base));
    const second = await store.create(botId, input, new Date(base));
    const results = await Promise.allSettled([store.update(botId, first.id, { after: [second.id] }), store.update(botId, second.id, { after: [first.id] })]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected"]);
    expect((await store.list(botId)).map((automation) => automation.after ?? [])).toEqual([[second.id], []]);
  });

  it("admits a ready slot once across racing calls and a store restart", async () => {
    const prerequisite = await store.create(botId, input, new Date(base));
    const dependent = await store.create(botId, { ...input, after: [prerequisite.id] }, new Date(base));
    await store.record(botId, prerequisite.id, ended());
    const results = await Promise.all([store.admit(botId, dependent.id, monday, attempt()), store.admit(botId, dependent.id, monday, attempt())]);
    expect(results.map((result) => result.admitted)).toEqual([true, false]);
    const restarted = new AutomationStore(bots);
    expect((await restarted.admit(botId, dependent.id, monday, attempt())).admitted).toBe(false);
    expect((await restarted.list(botId))[1].runs).toHaveLength(1);
  });

  it("requires the current newest slot but permits manual runs independently", async () => {
    const prerequisite = await store.create(botId, input, new Date(base));
    const dependent = await store.create(botId, { ...input, after: [prerequisite.id] }, new Date(base));
    await store.record(botId, prerequisite.id, ended(later));
    expect((await store.admit(botId, dependent.id, monday, attempt())).admitted).toBe(false);
    expect((await store.admit(botId, dependent.id, null, attempt())).admitted).toBe(true);
    expect((await store.list(botId))[1].lastSlot).toBe(base);
    expect((await store.admit(botId, dependent.id, later, attempt())).admitted).toBe(true);
  });

  it("rejects a stale scheduled snapshot after its dependency list is cleared", async () => {
    const prerequisite = await store.create(botId, input, new Date(base));
    const dependent = await store.create(botId, { ...input, after: [prerequisite.id] }, new Date(base));
    await store.record(botId, prerequisite.id, ended());
    await store.update(botId, dependent.id, { after: [] });
    const path = join(bots.dir(botId), "automations.json");
    const before = await readFile(path, "utf8");
    expect((await store.admit(botId, dependent.id, monday, attempt(), [prerequisite.id])).admitted).toBe(false);
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it.each(["new", "zone-update", "zone-reviewed", "zone-dependent"])("rejects weekly workspace incompatibility on %s", async (action) => {
    const prerequisite = await store.create(botId, input, new Date(base));
    const dependent = await store.create(botId, { ...input, after: [prerequisite.id] }, new Date(base));
    const path = join(bots.dir(botId), "automations.json");
    const before = await readFile(path, "utf8");
    const schedule = { ...input.schedule, timezone: "America/Los_Angeles" };
    const operations: Record<string, () => Promise<unknown>> = {
      new: () => store.update(botId, prerequisite.id, { runIn: "new" }),
      "zone-update": () => store.update(botId, prerequisite.id, { schedule }),
      "zone-reviewed": () => store.reviewed(botId, prerequisite.id, JSON.stringify(prerequisite), "update", { schedule }),
      "zone-dependent": () => store.update(botId, dependent.id, { schedule }),
    };
    await expect(operations[action]()).rejects.toThrow(/weekly workspace|timezone/);
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it("rejects replacing dependencies even when the replacement has the same ready slot", async () => {
    const first = await store.create(botId, input, new Date(base));
    const second = await store.create(botId, input, new Date(base));
    const dependent = await store.create(botId, { ...input, after: [first.id] }, new Date(base));
    await store.record(botId, first.id, ended());
    await store.record(botId, second.id, ended());
    await store.update(botId, dependent.id, { after: [second.id] });
    const path = join(bots.dir(botId), "automations.json");
    const before = await readFile(path, "utf8");
    expect((await store.admit(botId, dependent.id, monday, attempt(), [first.id])).admitted).toBe(false);
    expect(await readFile(path, "utf8")).toBe(before);
    expect((await store.admit(botId, dependent.id, null, attempt(), [first.id])).admitted).toBe(true);
  });

  it("rejects creating a weekly dependency on a non-weekly prerequisite", async () => {
    const prerequisite = await store.create(botId, { ...input, runIn: "new" }, new Date(base));
    const path = join(bots.dir(botId), "automations.json");
    const before = await readFile(path, "utf8");
    await expect(store.create(botId, { ...input, after: [prerequisite.id] }, new Date(base))).rejects.toThrow(/weekly workspace/);
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it("treats an omitted timezone as the daemon timezone", async () => {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const prerequisite = await store.create(botId, { ...input, schedule: { ...input.schedule, timezone: undefined } }, new Date(base));
    const dependent = await store.create(botId, { ...input, schedule: { ...input.schedule, timezone }, after: [prerequisite.id] }, new Date(base));
    await store.record(botId, prerequisite.id, ended());
    expect(afterDue(dependent, await store.list(botId))?.toISOString()).toBe(monday);
  });
});

describe("Run after readiness", () => {
  it("blocks latest scheduled slots from different Monday weeks", () => {
    expect(afterDue(row("dependent", { after: ["first", "second"] }), [row("first", { runs: [ended()] }), row("second", { runs: [ended("2026-12-14T09:00:00.000Z")] })])).toBeNull();
  });

  it("blocks weekly prerequisites with different effective timezones or run locations", () => {
    expect(afterDue(row("dependent", { after: ["first"] }), [row("first", { runs: [ended()], schedule: { ...input.schedule, timezone: "America/Los_Angeles" } })])).toBeNull();
    expect(afterDue(row("dependent", { after: ["first"] }), [row("first", { runs: [ended()], runIn: "new" })])).toBeNull();
  });

  it("blocks a Sunday-Monday boundary but permits Monday-Tuesday in one workspace week", () => {
    const dependent = row("dependent", { after: ["first", "second"] });
    expect(afterDue(dependent, [row("first", { runs: [ended("2026-12-06T23:00:00.000Z")] }), row("second", { runs: [ended()] })])).toBeNull();
    expect(afterDue(dependent, [row("first", { runs: [ended()] }), row("second", { runs: [ended("2026-12-08T09:00:00.000Z")] })])?.toISOString()).toBe("2026-12-08T09:00:00.000Z");
  });

  it("retains a progress barrier rather than a calendar join for non-weekly dependents", () => {
    expect(afterDue(row("dependent", { runIn: "new", after: ["first", "second"] }), [row("first", { runs: [ended()] }), row("second", { runs: [ended("2026-12-14T09:00:00.000Z")] })])?.toISOString()).toBe("2026-12-14T09:00:00.000Z");
  });

  it("does not backfill an older completed batch hidden by a newer running prerequisite", () => {
    expect(afterDue(row("dependent", { after: ["first", "second"] }), [row("first", { runs: [{ ...ended("2026-12-14T09:00:00.000Z"), phase: "running" }, ended()] }), row("second", { runs: [ended()] })])).toBeNull();
  });

  it("continues a linear dependency chain using the inherited scheduled slot", () => {
    expect(afterDue(row("dependent", { after: ["intermediate"] }), [row("intermediate", { after: ["first"], runs: [ended()] }), row("first", { runs: [ended()] })])?.toISOString()).toBe(monday);
  });
  it("waits for both staggered prerequisites and consumes the newest slot", () => {
    const dependent = row("dependent", { after: ["first", "second"] });
    expect(afterDue(dependent, [row("first", { runs: [ended()] }), row("second", { runs: [ended(base)] })])).toBeNull();
    expect(afterDue(dependent, [row("first", { runs: [ended()] }), row("second", { runs: [ended(later)] })])?.toISOString()).toBe(later);
    expect(afterDue({ ...dependent, lastSlot: later }, [row("first", { runs: [ended()] }), row("second", { runs: [ended(later)] })])).toBeNull();
  });

  it.each(["succeeded", "failed", "canceled", "skipped"])("accepts ended %s runs", (result) => {
    const run = { ...ended(), status: result === "skipped" ? "skipped" as const : "failed" as const, outcome: result === "skipped" ? undefined : result as "succeeded" | "failed" | "canceled" };
    expect(afterDue(row("dependent", { after: ["first"] }), [row("first", { runs: [run] })])?.toISOString()).toBe(monday);
  });

  it.each(["creating", "dispatching", "running", "waiting_permission", "unknown"] as const)("blocks a latest scheduled run in phase %s", (phase) => {
    expect(afterDue(row("dependent", { after: ["first"] }), [row("first", { runs: [{ ...ended(later), phase }, ended()] })])).toBeNull();
  });

  it("chooses newest scheduled slot rather than history order or a manual run", () => {
    expect(afterDue(row("dependent", { after: ["first"] }), [row("first", { runs: [{ ...ended(later), trigger: "manual", slot: null }, ended(), ended(later)] })])?.toISOString()).toBe(later);
  });

  it.each([
    ["missing", []], ["paused", [row("first", { active: false, runs: [ended()] })]],
    ["Home", [row("first", { runIn: "home", runs: [ended()] })]],
    ["manual only", [row("first", { runs: [{ ...ended(), trigger: "manual", slot: null }] })]],
    ["legacy trigger", [row("first", { runs: [{ ...ended(), trigger: undefined }] })]],
    ["invalid slot", [row("first", { runs: [ended("not-a-date")] })]],
    ["null slot", [row("first", { runs: [{ ...ended(), slot: null }] })]],
    ["empty history", [row("first")]],
  ] as const)("blocks %s prerequisites", (_name, rows) => {
    expect(afterDue(row("dependent", { after: ["first"] }), [...rows])).toBeNull();
  });

  it("uses createdAt when no slot exists and blocks paused dependents", () => {
    expect(afterDue(row("dependent", { after: ["first"], lastSlot: null, createdAt: later }), [row("first", { runs: [ended()] })])).toBeNull();
    expect(afterDue(row("dependent", { after: ["first"], active: false }), [row("first", { runs: [ended()] })])).toBeNull();
  });

  it("loads old rows without requiring a stored dependency default", () => {
    expect(automationSchema.parse(row("old")).after).toBeUndefined();
  });
});
