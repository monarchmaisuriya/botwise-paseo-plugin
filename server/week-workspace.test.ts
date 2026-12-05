import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { BotStore } from "./store";
import { mondayOf, ensureWeekWorkspace, startWeekRun } from "./week-workspace";
import { AutomationFolderError, resolveFolder } from "./automation-folder";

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
  const bot = await bots.save({ name: "Scout", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true, cwd: root });
  const workspaces = new Map<string, { id: string; name: string; workspaceDirectory: string | null; metadata: unknown; archivingAt: string | null; background: boolean }>();
  const tabs: Record<string, unknown>[] = [];
  const paseo = { workspaces: {
    create: async (input: { title: string; source: { path: string }; metadata: unknown; background: boolean }) => { const id = `workspace-${workspaces.size + 1}`; workspaces.set(id, { id, name: input.title, workspaceDirectory: input.source.path, metadata: input.metadata, archivingAt: null, background: input.background }); return { id }; },
    ref: (id: string) => ({ refresh: async () => workspaces.get(id) ?? null, agents: { create: async (input: Record<string, unknown>) => { tabs.push({ ...input, workspaceId: id }); return { id: input.agentId }; } } }),
  } };
  return { root, bots, bot, workspaces, tabs, paseo };
}

it("reuses a canonical folder workspace without changing the legacy week map", async () => {
  const f = await setup();
  await mkdir(join(f.root, "tech"));
  await f.bots.mark(f.bot.id, { weekWorkspaces: { "2026-12-07": "legacy" } });
  const first = await ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07", "tech");
  expect(await ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07", "tech")).toBe(first);
  expect(f.workspaces.get(first)).toMatchObject({ name: "Scout · tech · 2026-12-07", workspaceDirectory: await realpath(join(f.root, "tech")), metadata: { botwise: { botId: f.bot.id, week: "2026-12-07", folder: "tech" } } });
  expect((await f.bots.get(f.bot.id)).weekWorkspaces).toEqual({ "2026-12-07": "legacy" });
  expect((await f.bots.get(f.bot.id)).folderWeekWorkspaces).toEqual({ tech: { "2026-12-07": first } });
});

it("serializes different folders and the default workspace without losing mappings", async () => {
  const f = await setup();
  await mkdir(join(f.root, "tech"));
  await mkdir(join(f.root, "problems"));
  const ids = await Promise.all([
    ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07", "tech"),
    ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07", "problems"),
    ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07"),
  ]);
  expect(ids).toEqual(["workspace-1", "workspace-2", "workspace-3"]);
  const current = await f.bots.get(f.bot.id);
  expect(current.folderWeekWorkspaces).toEqual({ tech: { "2026-12-07": "workspace-1" }, problems: { "2026-12-07": "workspace-2" } });
  expect(current.weekWorkspaces).toEqual({ "2026-12-07": "workspace-3" });
});

it.each(["metadata", "directory", "missing directory"])("refuses a saved folder workspace with wrong %s without replacement", async (fault) => {
  const f = await setup();
  await mkdir(join(f.root, "tech"));
  await ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07", "tech");
  const workspace = f.workspaces.get("workspace-1")!;
  if (fault === "metadata") workspace.metadata = { botwise: { botId: f.bot.id, week: "2026-12-07", folder: "problems" } };
  if (fault === "directory") workspace.workspaceDirectory = f.root;
  if (fault === "missing directory") workspace.workspaceDirectory = null;
  await expect(ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07", "tech")).rejects.toBeInstanceOf(AutomationFolderError);
  expect(f.workspaces.size).toBe(1);
});

it("refuses a newly created workspace in the wrong directory before storing or starting it", async () => {
  const f = await setup();
  await mkdir(join(f.root, "tech"));
  const create = f.paseo.workspaces.create;
  f.paseo.workspaces.create = async (input) => { const workspace = await create(input); f.workspaces.get(workspace.id)!.workspaceDirectory = f.root; return workspace; };
  await expect(startWeekRun(f.paseo as never, f.bots, f.bot, { id: "digest", name: "Radar", folder: "tech", schedule: {} } as never, new Date("2026-12-07"), "at", "child", "Read")).rejects.toBeInstanceOf(AutomationFolderError);
  expect(f.tabs).toEqual([]);
  expect((await f.bots.get(f.bot.id)).folderWeekWorkspaces).toBeUndefined();
});

it("refuses a missing automation folder without creating a workspace", async () => {
  const f = await setup();
  await expect(ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07", "missing")).rejects.toBeInstanceOf(AutomationFolderError);
  expect(f.workspaces.size).toBe(0);
});

it("rejects a changed bot root inside the shared queue", async () => {
  const f = await setup();
  const newRoot = join(f.root, "moved");
  await mkdir(newRoot);
  await f.bots.save({ id: f.bot.id, name: "Scout", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true, cwd: newRoot });
  await expect(ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07")).rejects.toBeInstanceOf(AutomationFolderError);
  expect(f.workspaces.size).toBe(0);
});

it("rejects a bot root changed during workspace creation before starting a tab", async () => {
  const f = await setup();
  const newRoot = join(f.root, "moved");
  await mkdir(newRoot);
  const create = f.paseo.workspaces.create;
  f.paseo.workspaces.create = async (input) => { const workspace = await create(input); await f.bots.save({ id: f.bot.id, name: "Scout", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true, cwd: newRoot }); return workspace; };
  await expect(startWeekRun(f.paseo as never, f.bots, f.bot, { id: "digest", name: "Radar", schedule: {} } as never, new Date("2026-12-07"), "at", "child", "Read")).rejects.toBeInstanceOf(AutomationFolderError);
  expect(f.tabs).toEqual([]);
});

it("rejects a symlink retargeted after dispatch resolution even within the same root", async () => {
  const f = await setup();
  await mkdir(join(f.root, "first"));
  await mkdir(join(f.root, "second"));
  await symlink(join(f.root, "first"), join(f.root, "tech"));
  const target = await resolveFolder(f.bot.cwd, "tech");
  await rm(join(f.root, "tech"));
  await symlink(join(f.root, "second"), join(f.root, "tech"));
  await expect(startWeekRun(f.paseo as never, f.bots, f.bot, { id: "digest", name: "Radar", folder: "tech", schedule: {} } as never, new Date("2026-12-07"), "at", "child", "Read", target)).rejects.toBeInstanceOf(AutomationFolderError);
  expect(f.workspaces.size).toBe(0);
  expect(f.tabs).toEqual([]);
});

it("rejects a symlink escaping during workspace creation before starting a tab", async () => {
  const f = await setup();
  const outside = await mkdtemp(join(tmpdir(), "botwise-week-outside-")); roots.push(outside);
  await mkdir(join(f.root, "first"));
  await symlink(join(f.root, "first"), join(f.root, "tech"));
  const create = f.paseo.workspaces.create;
  f.paseo.workspaces.create = async (input) => { const workspace = await create(input); await rm(join(f.root, "tech")); await symlink(outside, join(f.root, "tech")); return workspace; };
  await expect(startWeekRun(f.paseo as never, f.bots, f.bot, { id: "digest", name: "Radar", folder: "tech", schedule: {} } as never, new Date("2026-12-07"), "at", "child", "Read")).rejects.toBeInstanceOf(AutomationFolderError);
  expect(f.tabs).toEqual([]);
});

it("trims twelve weeks per folder while preserving other folders and the downgrade-safe legacy map", async () => {
  const f = await setup();
  await mkdir(join(f.root, "tech"));
  const old = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`2026-${String(index + 1).padStart(2, "0")}-01`, `old-${index}`]));
  await f.bots.mark(f.bot.id, { weekWorkspaces: { "2026-12-07": "legacy" }, folderWeekWorkspaces: { tech: old, problems: { "2026-12-07": "other" } } });
  await ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2027-01-04", "tech");
  const current = await f.bots.get(f.bot.id);
  expect(Object.keys(current.folderWeekWorkspaces!.tech)).toHaveLength(12);
  expect(current.folderWeekWorkspaces!.tech["2026-01-01"]).toBeUndefined();
  expect(current.folderWeekWorkspaces!.tech["2027-01-04"]).toBe("workspace-1");
  expect(current.folderWeekWorkspaces!.problems).toEqual({ "2026-12-07": "other" });
  expect(current.weekWorkspaces).toEqual({ "2026-12-07": "legacy" });
});

it("retains legacy no-folder reuse when actual workspace directory is unavailable", async () => {
  const f = await setup();
  await ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07");
  f.workspaces.get("workspace-1")!.workspaceDirectory = null;
  expect(await ensureWeekWorkspace(f.paseo as never, f.bots, f.bot, "2026-12-07")).toBe("workspace-1");
});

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
