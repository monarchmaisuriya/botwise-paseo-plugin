import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { archiveFor, deletedBotIds, deleteBot, startupCleanup, checkWorkspaceAdmission, finishWorkspaceAdmission, cleanupLateCreation } from "./bot-cleanup";
import { BotStore } from "./store";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))); roots.length = 0; });
const agent = (id: string, botId: string | null, workspaceId: string, archivedAt: string | null = null, parentAgentId: string | null = null) => ({ id, metadata: botId ? { botwise: { botId } } : {}, workspaceId, archivedAt, labels: parentAgentId ? { "paseo.parent-agent-id": parentAgentId } : {} });
function fixture(agents: ReturnType<typeof agent>[], workspaces = [{ id: "home", workspaceKind: "directory" }]) {
  const archivedAgents: string[] = [], archivedWorkspaces: string[] = [];
  const paseo = {
    agents: { list: async () => ({ entries: agents.map((agent) => ({ agent })), pageInfo: { hasMore: false } }), ref: (id: string) => ({ archive: async () => { archivedAgents.push(id); agents.find((agent) => agent.id === id)!.archivedAt = "archived"; return { archivedAt: "archived" }; } }) },
    workspaces: { list: async () => ({ entries: workspaces, pageInfo: { hasMore: false } }), archive: async (id: string) => { archivedWorkspaces.push(id); return { archivedAt: "archived", error: null }; } },
    terminals: { list: async () => ({ entries: [] }) },
  };
  return { paseo, archivedAgents, archivedWorkspaces };
}

it("archives only bound chats and bot-only directory workspaces, preserving checkouts and mixed ownership", async () => {
  const f = fixture([agent("own", "test-aaaaaa", "home"), agent("hidden", "test-aaaaaa", "hidden"), agent("worker", "test-aaaaaa", "worktree"), agent("project-bot", "test-aaaaaa", "mixed"), agent("owner", null, "mixed"), agent("old", "test-aaaaaa", "home", "archived")], [{ id: "home", workspaceKind: "directory" }, { id: "hidden", workspaceKind: "directory" }, { id: "worktree", workspaceKind: "worktree" }, { id: "mixed", workspaceKind: "directory" }]);
  const result = await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true });
  expect(f.archivedAgents).toEqual(["own", "hidden", "worker", "project-bot"]);
  expect(f.archivedWorkspaces).toEqual(["home", "hidden"]);
  expect(result.leftOpen).toEqual([{ id: "worktree", kind: "worktree" }, { id: "mixed", kind: "directory" }]);
});

it("archives a weekly directory workspace containing three tabs owned by the deleted bot", async () => {
  const f = fixture([agent("radar", "test-aaaaaa", "week"), agent("problems", "test-aaaaaa", "week"), agent("brief", "test-aaaaaa", "week")], [{ id: "week", workspaceKind: "directory" }]);
  await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true });
  expect(f.archivedAgents).toEqual(["radar", "problems", "brief"]);
  expect(f.archivedWorkspaces).toEqual(["week"]);
});

it("archives an empty weekly workspace with exact bot metadata after first-tab failure", async () => {
  const f = fixture([], [{ id: "week", workspaceKind: "directory", metadata: { botwise: { botId: "test-aaaaaa", week: "2026-12-07" } } } as never]);
  const result = await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true });
  expect(f.archivedWorkspaces).toEqual(["week"]);
  expect(result.failures).toEqual([]);
});

it.each([
  ["an automation workspace", { botId: "test-aaaaaa", automation: "weekly-build" }],
  ["a chats workspace", { botId: "test-aaaaaa", chats: true }],
])("archives an empty %s marked with the deleted bot's metadata", async (_case, metadata) => {
  const f = fixture([], [{ id: "own", workspaceKind: "directory", metadata: { botwise: metadata } } as never]);
  const result = await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true });
  expect(f.archivedWorkspaces).toEqual(["own"]);
  expect(result.failures).toEqual([]);
});

it("lists a worker's empty worktree workspace as left open, never archiving it", async () => {
  const f = fixture([], [{ id: "worker", workspaceKind: "worktree", metadata: { botwise: { botId: "test-aaaaaa", worker: "attempt-1" } } } as never]);
  const result = await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true });
  expect(f.archivedWorkspaces).toEqual([]);
  expect(result.leftOpen).toEqual([{ id: "worker", kind: "worktree" }]);
});

it("ignores an empty workspace another bot owns", async () => {
  const f = fixture([], [{ id: "other", workspaceKind: "directory", metadata: { botwise: { botId: "other-bbbbbb", chats: true } } } as never]);
  const result = await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true });
  expect(f.archivedWorkspaces).toEqual([]);
  expect(result.leftOpen).toEqual([]);
});

it("refuses cascade archive of an unrelated descendant before touching chats", async () => {
  const f = fixture([agent("parent", "test-aaaaaa", "home"), agent("owner-child", null, "other", null, "parent")]);
  await expect(archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true })).rejects.toThrow("unrelated descendant");
  expect(f.archivedAgents).toEqual([]);
});

it("leaves a bot-only directory workspace open when it contains a terminal", async () => {
  const f = fixture([agent("bot", "test-aaaaaa", "home")]);
  f.paseo.terminals.list = async () => ({ entries: [{ id: "terminal" }] } as never);
  const result = await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true });
  expect(f.archivedAgents).toEqual(["bot"]);
  expect(f.archivedWorkspaces).toEqual([]);
  expect(result.leftOpen).toEqual([{ id: "home", kind: "directory" }]);
});

it("detects ownership added between the initial scan and workspace archive", async () => {
  const agents = [agent("bot", "test-aaaaaa", "home")];
  const f = fixture(agents);
  f.paseo.agents.ref = (id) => ({ archive: async () => { f.archivedAgents.push(id); agents[0].archivedAt = "archived"; agents.push(agent("owner", null, "home")); return { archivedAt: "archived" }; } });
  const result = await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true });
  expect(f.archivedWorkspaces).toEqual([]);
  expect(result.leftOpen).toEqual([{ id: "home", kind: "directory" }]);
});

it("treats a workspace error response as failure", async () => {
  const f = fixture([agent("bot", "test-aaaaaa", "home")]);
  f.paseo.workspaces.archive = async () => ({ archivedAt: null, error: "archive rejected" }) as never;
  const result = await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: false });
  expect(result.archivedWorkspaceIds).toEqual([]);
  expect(result.failures).toEqual(["Workspace home: archive rejected"]);
});

it("leaves a workspace open, with Paseo's reasons, when Paseo's archive checks block it", async () => {
  const f = fixture([agent("bot", "test-aaaaaa", "home")]);
  f.paseo.workspaces.archive = async () => ({ archivedAt: null, error: null, warnings: [{ code: "directory.not_empty", message: "The folder has files that are not in Git." }] }) as never;
  const result = await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true });
  expect(result.archivedWorkspaceIds).toEqual([]);
  expect(result.failures).toEqual([]);
  expect(result.leftOpen).toEqual([{ id: "home", kind: "directory", reason: "The folder has files that are not in Git." }]);
});

it("scans every agent page beyond the sidebar cap", async () => {
  const f = fixture([]);
  let calls = 0;
  f.paseo.agents.list = async () => {
    calls++;
    return calls % 2 ? { entries: [], pageInfo: { hasMore: true, nextCursor: "older" } } as never : { entries: [{ agent: agent("old-bot", "test-aaaaaa", "worktree", "archived") }], pageInfo: { hasMore: false } };
  };
  f.paseo.workspaces.list = async () => ({ entries: [{ id: "worktree", workspaceKind: "worktree" }], pageInfo: { hasMore: false } });
  expect((await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true })).leftOpen).toEqual([{ id: "worktree", kind: "worktree" }]);
  expect(calls).toBe(2);
});

it("selects valid trashed bot directories only when no current bot directory exists", async () => {
  const root = await mkdtemp(join(tmpdir(), "botwise-trash-")); roots.push(root);
  await mkdir(join(root, "trash", "test-aaaaaa-20261203T062149Z"), { recursive: true });
  await mkdir(join(root, "trash", "live-bbbbbb-20261203T062149Z"), { recursive: true });
  await mkdir(join(root, "trash", "invalid-folder"), { recursive: true });
  await mkdir(join(root, "bots", "live-bbbbbb"), { recursive: true });
  expect(await deletedBotIds(root)).toEqual(["test-aaaaaa"]);
});

it("leaves the bot folder intact and names partial progress if the first pass fails", async () => {
  const root = await mkdtemp(join(tmpdir(), "botwise-delete-")); roots.push(root);
  const bots = new BotStore(root);
  const bot = await bots.save({ name: "Test", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true });
  const f = fixture([agent("first", bot.id, "home"), agent("second", bot.id, "home")]);
  f.paseo.agents.ref = (id) => ({ archive: async () => { if (id === "second") throw new Error("agent busy"); f.archivedAgents.push(id); return { archivedAt: "archived" }; } });
  await expect(deleteBot(f.paseo as never, bots, bot.id)).rejects.toThrow("Nothing moved to trash. 1 chats archived before the error: Chat second: agent busy");
  expect((await bots.get(bot.id)).id).toBe(bot.id);
  expect(f.archivedAgents).toEqual(["first"]);
});

it("returns successful deletion with a warning when the post-move scan fails", async () => {
  const root = await mkdtemp(join(tmpdir(), "botwise-delete-")); roots.push(root);
  const bots = new BotStore(root);
  const bot = await bots.save({ name: "Test", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true });
  const f = fixture([]);
  let calls = 0;
  f.paseo.agents.list = async () => { if (++calls === 2) throw new Error("disconnected"); return { entries: [], pageInfo: { hasMore: false } }; };
  const result = await deleteBot(f.paseo as never, bots, bot.id);
  expect(result.warning).toBe("Final cleanup scan failed: disconnected");
  expect(await deletedBotIds(root)).toEqual([bot.id]);
});

it("runs startup cleanup once even when connects overlap", async () => {
  const root = await mkdtemp(join(tmpdir(), "botwise-sweep-")); roots.push(root);
  await mkdir(join(root, "trash", "test-aaaaaa-20261203T062149Z"), { recursive: true });
  const f = fixture([agent("bot", "test-aaaaaa", "home")]);
  const sweep = startupCleanup(async () => new BotStore(root), async () => {});
  await Promise.all([sweep(f.paseo as never), sweep(f.paseo as never)]);
  expect(f.archivedAgents).toEqual(["bot"]);
  expect(f.archivedWorkspaces).toEqual(["home"]);
});

it("returns a warning for a workspace archive failure after the folder moves", async () => {
  const root = await mkdtemp(join(tmpdir(), "botwise-delete-")); roots.push(root);
  const bots = new BotStore(root);
  const bot = await bots.save({ name: "Test", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true });
  const agents = [agent("first", bot.id, "home")];
  const f = fixture(agents);
  let scans = 0;
  f.paseo.agents.list = async () => { if (++scans === 3) agents.push(agent("late", bot.id, "late-home")); return { entries: agents.map((agent) => ({ agent })), pageInfo: { hasMore: false } }; };
  f.paseo.workspaces.list = async () => ({ entries: scans >= 3 ? [{ id: "late-home", workspaceKind: "directory" }] : [{ id: "home", workspaceKind: "directory" }], pageInfo: { hasMore: false } });
  f.paseo.workspaces.archive = async (id) => { if (id === "late-home") return { error: "workspace locked", archivedAt: null } as never; f.archivedWorkspaces.push(id); return { archivedAt: "archived", error: null }; };
  const result = await deleteBot(f.paseo as never, bots, bot.id);
  expect(result.archived).toBe(2);
  expect(result.warning).toContain("Workspace late-home: workspace locked");
  expect(await deletedBotIds(root)).toEqual([bot.id]);
});

it("stops a partial paginated scan before any archive call", async () => {
  const f = fixture([agent("bot", "test-aaaaaa", "home")]);
  f.paseo.agents.list = async () => ({ entries: [{ agent: agent("bot", "test-aaaaaa", "home") }], pageInfo: { hasMore: true, nextCursor: null } }) as never;
  await expect(archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true })).rejects.toThrow("new page cursor");
  expect(f.archivedAgents).toEqual([]);
  expect(f.archivedWorkspaces).toEqual([]);
});

it("retains a workspace with a creation already admitted and rejects new admission during archive", async () => {
  const f = fixture([agent("bot", "test-aaaaaa", "admitted")], [{ id: "admitted", workspaceKind: "directory" }]);
  checkWorkspaceAdmission("admitted");
  expect((await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true })).leftOpen).toEqual([{ id: "admitted", kind: "directory" }]);
  finishWorkspaceAdmission("admitted");
  let rejected = false;
  f.paseo.workspaces.archive = async () => { try { checkWorkspaceAdmission("admitted"); } catch { rejected = true; } return { archivedAt: "archived", error: null }; };
  await archiveFor(f.paseo as never, ["test-aaaaaa"], { stopOnFailure: true });
  expect(rejected).toBe(true);
});

it("archives a bound chat created after deletion completed", async () => {
  const root = await mkdtemp(join(tmpdir(), "botwise-late-")); roots.push(root);
  await mkdir(join(root, "trash", "test-aaaaaa-20261203T062149Z"), { recursive: true });
  const f = fixture([agent("late", "test-aaaaaa", "home")]);
  await cleanupLateCreation(f.paseo as never, new BotStore(root), { metadata: { botwise: { botId: "test-aaaaaa" } } });
  expect(f.archivedAgents).toEqual(["late"]);
  expect(f.archivedWorkspaces).toEqual(["home"]);
});
