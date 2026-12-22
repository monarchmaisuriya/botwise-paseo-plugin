import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { BotStore } from "./store";
import { automationWorkspace, botChatsWorkspace, workerWorkspace } from "./placement";
import { AutomationFolderError } from "./automation-folder";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))); roots.length = 0; });

type FakeWorkspace = { id: string; name: string; workspaceDirectory: string | null; metadata: unknown; archivingAt: string | null; background: boolean };

async function setup() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "botwise-placement-"))); roots.push(root);
  const bots = new BotStore(root);
  const bot = await bots.save({ name: "Reporter", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true, cwd: root });
  await mkdir(join(root, "build"));
  await mkdir(join(root, "tech"));
  const workspaces = new Map<string, FakeWorkspace>();
  const created: { title: string; source: unknown; background: boolean; metadata: unknown }[] = [];
  let next = 0;
  const paseo = { workspaces: {
    create: async (input: { title: string; source: { path: string }; metadata: unknown; background: boolean }) => {
      created.push(input);
      const id = `workspace-${++next}`;
      workspaces.set(id, { id, name: input.title, workspaceDirectory: input.source.path, metadata: input.metadata, archivingAt: null, background: input.background });
      return { id };
    },
    ref: (id: string) => ({ refresh: async () => workspaces.get(id) ?? null }),
  } };
  const automation = { id: "weekly-build", name: "Weekly Build Update" };
  return { root, bots, bot, workspaces, created, paseo, automation };
}

it("creates one hidden workspace for an automation on its first run and reuses it on the next", async () => {
  const f = await setup();
  const cwd = join(f.root, "build");
  const first = await automationWorkspace(f.paseo as never, f.bots, f.bot, f.automation, cwd);
  const second = await automationWorkspace(f.paseo as never, f.bots, f.bot, f.automation, cwd);
  expect(second).toBe(first);
  expect(f.created).toEqual([{ source: { kind: "directory", path: cwd }, title: "Reporter · Weekly Build Update", background: true, metadata: { botwise: { botId: f.bot.id, automation: "weekly-build" } } }]);
  expect((await f.bots.get(f.bot.id)).automationWorkspaces).toEqual({ "weekly-build": first });
});

it("creates one workspace when two runs of the same automation start at once", async () => {
  const f = await setup();
  const cwd = join(f.root, "build");
  const ids = await Promise.all([automationWorkspace(f.paseo as never, f.bots, f.bot, f.automation, cwd), automationWorkspace(f.paseo as never, f.bots, f.bot, f.automation, cwd)]);
  expect(ids[0]).toBe(ids[1]);
  expect(f.workspaces.size).toBe(1);
});

it("keeps each automation's entry when different automations start at once", async () => {
  const f = await setup();
  const ids = await Promise.all([
    automationWorkspace(f.paseo as never, f.bots, f.bot, f.automation, join(f.root, "build")),
    automationWorkspace(f.paseo as never, f.bots, f.bot, { id: "weekly-tech", name: "Weekly Tech Update" }, join(f.root, "tech")),
  ]);
  expect((await f.bots.get(f.bot.id)).automationWorkspaces).toEqual({ "weekly-build": ids[0], "weekly-tech": ids[1] });
});

it("creates a new workspace and replaces the entry when the automation's folder changed", async () => {
  const f = await setup();
  const first = await automationWorkspace(f.paseo as never, f.bots, f.bot, f.automation, join(f.root, "build"));
  const second = await automationWorkspace(f.paseo as never, f.bots, f.bot, f.automation, join(f.root, "tech"));
  expect(second).not.toBe(first);
  expect(f.workspaces.get(first)?.archivingAt).toBeNull();
  expect((await f.bots.get(f.bot.id)).automationWorkspaces).toEqual({ "weekly-build": second });
});

it.each(["archived", "missing"])("replaces a saved workspace that is %s", async (fault) => {
  const f = await setup();
  const cwd = join(f.root, "build");
  const first = await automationWorkspace(f.paseo as never, f.bots, f.bot, f.automation, cwd);
  if (fault === "archived") f.workspaces.get(first)!.archivingAt = "2026-12-22T00:00:00Z";
  else f.workspaces.delete(first);
  const second = await automationWorkspace(f.paseo as never, f.bots, f.bot, f.automation, cwd);
  expect(second).not.toBe(first);
  expect((await f.bots.get(f.bot.id)).automationWorkspaces).toEqual({ "weekly-build": second });
});

it.each([
  ["another bot", (bot: string) => ({ botwise: { botId: "other-bot", automation: "weekly-build" } })],
  ["another automation", (bot: string) => ({ botwise: { botId: bot, automation: "weekly-tech" } })],
  ["no Botwise metadata", () => ({})],
])("refuses a saved workspace owned by %s and creates nothing", async (_case, metadata) => {
  const f = await setup();
  const cwd = join(f.root, "build");
  const first = await automationWorkspace(f.paseo as never, f.bots, f.bot, f.automation, cwd);
  f.workspaces.get(first)!.metadata = metadata(f.bot.id);
  await expect(automationWorkspace(f.paseo as never, f.bots, f.bot, f.automation, cwd)).rejects.toBeInstanceOf(AutomationFolderError);
  expect(f.workspaces.size).toBe(1);
});

it("refuses a paused bot without creating a workspace", async () => {
  const f = await setup();
  await f.bots.patch(f.bot.id, { enabled: false });
  await expect(automationWorkspace(f.paseo as never, f.bots, f.bot, f.automation, join(f.root, "build"))).rejects.toThrow("paused");
  expect(f.workspaces.size).toBe(0);
});

it("keeps one hidden chats workspace per bot in the bot's working folder, and replaces it when the folder changed", async () => {
  const f = await setup();
  const first = await botChatsWorkspace(f.paseo as never, f.bots, f.bot);
  expect(await botChatsWorkspace(f.paseo as never, f.bots, f.bot)).toBe(first);
  expect(f.created).toEqual([{ source: { kind: "directory", path: f.root }, title: "Reporter · Chats", background: true, metadata: { botwise: { botId: f.bot.id, chats: true } } }]);
  expect((await f.bots.get(f.bot.id)).chatsWorkspaceId).toBe(first);
  await f.bots.save({ id: f.bot.id, name: "Reporter", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true, cwd: join(f.root, "tech") });
  const moved = await botChatsWorkspace(f.paseo as never, f.bots, await f.bots.get(f.bot.id));
  expect(moved).not.toBe(first);
  expect(f.workspaces.get(moved)?.workspaceDirectory).toBe(join(f.root, "tech"));
});

it("refuses a saved chats workspace not marked as this bot's", async () => {
  const f = await setup();
  const first = await botChatsWorkspace(f.paseo as never, f.bots, f.bot);
  f.workspaces.get(first)!.metadata = { botwise: { botId: "other-bot", chats: true } };
  await expect(botChatsWorkspace(f.paseo as never, f.bots, f.bot)).rejects.toThrow(`not marked as this bot's. Nothing was started. To start a new one, remove "chatsWorkspaceId" from ${f.bot.id}/bot.json`);
});

it("gives each worker its own hidden worktree workspace", async () => {
  const f = await setup();
  const id = await workerWorkspace(f.paseo as never, f.bot, { id: "attempt-1", cwd: "/repo", branch: "fix-tap", base: "main" });
  expect(f.created.at(-1)).toEqual({ source: { kind: "worktree", cwd: "/repo", action: "branch-off", branchName: "fix-tap", baseBranch: "main" }, title: "Reporter · fix-tap", background: true, metadata: { botwise: { botId: f.bot.id, worker: "attempt-1" } } });
  expect(f.workspaces.has(id)).toBe(true);
  await workerWorkspace(f.paseo as never, f.bot, { id: "attempt-2", cwd: "/repo", branch: "fix-tab", base: null });
  expect(f.created.at(-1)?.source).toEqual({ kind: "worktree", cwd: "/repo", action: "branch-off", branchName: "fix-tab" });
});
