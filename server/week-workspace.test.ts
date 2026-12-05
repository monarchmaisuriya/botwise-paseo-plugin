import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { BotStore } from "./store";
import { mondayOf, ensureWeekWorkspace, startWeekRun } from "./week-workspace";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))); roots.length = 0; });

it("uses the previous Monday for Sunday evening in the automation timezone", () => {
  expect(mondayOf(new Date("2026-12-13T18:00:00Z"), "Asia/Kolkata")).toBe("2026-12-07");
});

it.each([
  ["2026-12-07T03:30:00Z", "Asia/Kolkata", "2026-12-07"],
  ["2026-12-11T03:30:00Z", "Asia/Kolkata", "2026-12-07"],
  ["2026-12-07T01:00:00Z", "America/Los_Angeles", "2026-11-30"],
  ["2027-01-01T03:30:00Z", "Asia/Kolkata", "2026-12-28"],
])("calculates local Monday for %s in %s", (at, zone, expected) => {
  expect(mondayOf(new Date(at), zone)).toBe(expected);
});

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "botwise-week-")); roots.push(root);
  const bots = new BotStore(root);
  const bot = await bots.save({ name: "Scout", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true });
  const workspaces = new Map<string, { id: string; name: string; metadata: unknown; archivingAt: string | null; background: boolean }>();
  const tabs: Record<string, unknown>[] = [];
  const paseo = { workspaces: {
    create: async (input: { title: string; metadata: unknown; background: boolean }) => { const id = `workspace-${workspaces.size + 1}`; workspaces.set(id, { id, name: input.title, metadata: input.metadata, archivingAt: null, background: input.background }); return { id }; },
    ref: (id: string) => ({ refresh: async () => workspaces.get(id) ?? null, agents: { create: async (input: Record<string, unknown>) => { tabs.push({ ...input, workspaceId: id }); return { id: input.agentId }; } } }),
  } };
  return { bots, bot, workspaces, tabs, paseo };
}

it("serializes stale snapshots to one workspace and preserves another week", async () => {
  const f = await setup();
  const ids = await Promise.all([ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07"), ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07")]);
  expect(ids).toEqual(["workspace-1", "workspace-1"]);
  expect(f.workspaces.get("workspace-1")?.name).toBe("Scout · 2026-12-07");
  await ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-14");
  expect((await f.bots.get(f.bot.id)).weekWorkspaces).toEqual({ "2026-12-07": "workspace-1", "2026-12-14": "workspace-2" });
});

it("hides the weekly workspace while leaving its report tab visible", async () => {
  const f = await setup();
  await startWeekRun(f.paseo as never, f.bots, f.bot, { id: "radar", name: "Tech radar", runtime: null, schedule: {} } as never, new Date("2026-12-07"), "at", "child", "Read");
  expect(f.workspaces.get("workspace-1")?.background).toBe(true);
  expect(f.tabs[0].background).toBe(false);
});

it("recreates an archived mapped workspace without reusing its identity", async () => {
  const f = await setup();
  await ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07");
  f.workspaces.get("workspace-1")!.archivingAt = "archived";
  expect(await ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07")).toBe("workspace-2");
});

it("recreates a mapped workspace whose exact refresh returns null", async () => {
  const f = await setup();
  await f.bots.mark(f.bot.id, { weekWorkspaces: { "2026-12-07": "missing" } });
  expect(await ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07")).toBe("workspace-1");
});

it("keeps both mappings when different weeks are selected concurrently from a stale bot", async () => {
  const f = await setup();
  await Promise.all([ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07"), ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-14")]);
  expect((await f.bots.get(f.bot.id)).weekWorkspaces).toEqual({ "2026-12-07": "workspace-1", "2026-12-14": "workspace-2" });
});

it("does not start a tab when the bot is paused during workspace creation", async () => {
  const f = await setup();
  const create = f.paseo.workspaces.create;
  f.paseo.workspaces.create = async (input) => { const workspace = await create(input); await f.bots.patch(f.bot.id, { enabled: false }); return workspace; };
  await expect(startWeekRun(f.paseo as never, f.bots, f.bot, { id: "digest", name: "Radar", schedule: {} } as never, new Date("2026-12-07"), "at", "child", "Read")).rejects.toThrow("paused");
  expect(f.tabs).toEqual([]);
});

it("does not replace a workspace on an inspection exception or foreign ownership", async () => {
  const f = await setup();
  await ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07");
  const unavailable = { workspaces: { ...f.paseo.workspaces, ref: () => ({ refresh: async () => { throw new Error("offline"); } }) } };
  await expect(ensureWeekWorkspace(unavailable as never, f.bots, f.bot, "2026-12-07")).rejects.toThrow("offline");
  f.workspaces.get("workspace-1")!.metadata = { botwise: { botId: "other-bot", week: "2026-12-07" } };
  await expect(ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07")).rejects.toThrow("ownership");
  expect(f.workspaces.size).toBe(1);
});

it("keeps only the newest twelve week mappings without archiving history", async () => {
  const f = await setup();
  const old = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`2026-${String(index + 1).padStart(2, "0")}-01`, `old-${index}`]));
  await f.bots.mark(f.bot.id, { weekWorkspaces: old });
  await ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2027-01-04");
  const map = (await f.bots.get(f.bot.id)).weekWorkspaces!;
  expect(Object.keys(map)).toHaveLength(12);
  expect(map["2026-01-01"]).toBeUndefined();
  expect(map["2027-01-04"]).toBe("workspace-1");
});

it("places a top-level visible tab with automation metadata and no Home delivery", async () => {
  const f = await setup();
  const automation = { id: "digest", name: "Tech radar", runtime: null, schedule: { timezone: "Asia/Kolkata" } };
  await startWeekRun(f.paseo as never, f.bots, f.bot, automation as never, new Date("2026-12-07T03:30:00Z"), "run-at", "child-id", "Report");
  expect(f.tabs).toEqual([{ agentId: "child-id", idempotencyKey: "botwise-automation:digest:run-at", clientMessageId: "botwise-automation:digest:run-at:initial", config: { provider: "claude/test" }, title: "Tech radar", background: false, prompt: "Report", workspaceId: "workspace-1", metadata: { botwise: { botId: f.bot.id, automation: "digest", automationRunAt: "run-at" } } }]);
  expect((await f.bots.get(f.bot.id)).homeChatId).toBeNull();
});
