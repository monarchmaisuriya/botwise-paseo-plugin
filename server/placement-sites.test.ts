import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BOT_METADATA_KEY, startChatRpc } from "../shared/bots";
import { route } from "./connectors/router";
import { Vault } from "./connectors/vault";
import { DelegationStore } from "./delegations";
import { ItemStore } from "./items";
import { registerRpcs } from "./rpc";
import { BotStore } from "./store";
import { WorkerStore } from "./workers";

// Every chat Botwise creates opens as a visible tab inside a hidden workspace, never as a top-level agent.

let root: string;
let bots: BotStore;
beforeEach(async () => { root = await realpath(await mkdtemp(join(tmpdir(), "botwise-sites-"))); bots = new BotStore(root); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function host() {
  const workspaces: { id: string; input: Record<string, unknown> }[] = [];
  const tabs: { workspaceId: string; input: Record<string, unknown> }[] = [];
  const topLevel = vi.fn();
  const paseo = {
    agents: { create: topLevel, ref: (id: string) => ({ refresh: async () => ({ agent: { id, archivedAt: null } }), send: async () => undefined }) },
    providers: { waitForReady: async () => ({ entries: [{ provider: "claude", modes: [{ id: "auto" }, { id: "default" }] }] }) },
    workspaces: {
      create: async (input: Record<string, unknown>) => { const id = `ws-${workspaces.length + 1}`; workspaces.push({ id, input }); return { id }; },
      ref: (workspaceId: string) => ({
        refresh: async () => { const found = workspaces.find((row) => row.id === workspaceId); return found ? { id: found.id, workspaceDirectory: (found.input.source as { path?: string }).path ?? null, metadata: found.input.metadata, archivingAt: null } : null; },
        agents: { create: async (input: Record<string, unknown>) => { tabs.push({ workspaceId, input }); return { id: (input.agentId as string | undefined) ?? `agent-${tabs.length}`, workspaceId }; } },
      }),
    },
  };
  return { paseo, workspaces, tabs, topLevel };
}

const scout = () => bots.save({ name: "Scout", purpose: "Synthetic", provider: "claude", model: "opus", modeId: null, enabled: true, cwd: root });

it("starts a chat from Botwise as a tab in the bot's hidden chats workspace", async () => {
  const bot = await scout();
  const h = host();
  const handlers = new Map<string, Function>();
  registerRpcs({ handle: (contract: { name: string }, handler: Function) => { handlers.set(contract.name, handler); return () => {}; } } as never, { getStore: async () => bots, getStores: async () => ({ bots }), connect: () => {} } as never);
  const result = await handlers.get(startChatRpc.name)!({ botId: bot.id, prompt: "hello" }, { paseo: h.paseo });
  expect(h.topLevel).not.toHaveBeenCalled();
  expect(h.workspaces).toEqual([{ id: "ws-1", input: expect.objectContaining({ background: true, metadata: { botwise: { botId: bot.id, chats: true } } }) }]);
  expect(h.tabs).toEqual([{ workspaceId: "ws-1", input: expect.objectContaining({ background: false, prompt: "hello", metadata: { [BOT_METADATA_KEY]: { botId: bot.id } } }) }]);
  expect(result.workspaceId).toBe("ws-1");
});

it("reserves a library chat only for a direct owner, never a guest",async () => {
  const bot = await scout();
  const h = host();
  const handlers = new Map<string, Function>();
  registerRpcs({ handle: (contract: { name: string }, handler: Function) => { handlers.set(contract.name, handler); return () => {}; } } as never, { getStore: async () => bots, getStores: async () => ({ bots }), connect: () => {} } as never);
  const call = (id:string) => handlers.get(startChatRpc.name)!({ botId:bot.id,library:true },{paseo:h.paseo,account:{id,service:false},origin:{sessionId:"test",transport:"direct"}});
  await expect(call("guest")).rejects.toThrow(/owner/);
  expect(h.tabs).toHaveLength(0);
  const { agentId } = await call("owner");
  const { libraryChat } = await import("./shared-resources");
  expect(await libraryChat(bots,bot.id,agentId,h.tabs[0].input.metadata)).toBe(true);
});

it("does not let a stale connector editor restore access revoked in Apps", async () => {
  const { registerHomeRpcs } = await import("./rpc-home");
  const { patchBotRpc } = await import("../shared/bots");
  const bot = await scout();
  const handlers = new Map<string, Function>();
  registerHomeRpcs({ handle: (contract: { name: string }, handler: Function) => { handlers.set(contract.name, handler); return () => {}; } } as never, { getStores: async () => ({ bots }), connect: () => {} } as never);
  const ctx = {paseo:host().paseo,account:{id:"owner",service:false},origin:{sessionId:"test",transport:"direct"}};
  const save = (expectedUpdatedAt?:string) => handlers.get(patchBotRpc.name)!({botId:bot.id,patch:{connectors:bot.connectors},expectedUpdatedAt},ctx);
  const { Library } = await import("./library");
  await new Library(bots).native(bot.id,"slack",false,bot.updatedAt);
  await expect(save()).rejects.toThrow(/Reload/);
  await expect(save(bot.updatedAt)).rejects.toThrow(/changed/);
  expect((await bots.get(bot.id)).connectors.slack?.on).toBe(false);
});

it("starts a Slack thread as a tab in the bot's hidden chats workspace", async () => {
  const bot = await scout();
  await bots.patch(bot.id, { connectors: { slack: { on: true, handle: "scout", channels: [] } } });
  const vault = new Vault(join(root, "connectors"));
  await vault.setCredentials("slack", { appToken: "dummy", botToken: "dummy", teamId: "T1", botUserId: "UBOT", botName: "dummy", ownerId: "U1" });
  const h = host();
  const result = await route({ bots, vault, paseo: () => h.paseo as never, log: () => undefined }, { kind: "slack", account: "slack:T1:U1", eventId: "slack:T1:U1:1", thread: "slack:T1:C1:1.1", where: "#eng", url: null, senderId: "U1", senderName: "Owner", fromOwner: true, text: "scout hi", handle: "scout", scope: "C1" });
  expect(result.outcome).toBe("started");
  expect(h.topLevel).not.toHaveBeenCalled();
  expect(h.tabs).toHaveLength(1);
  expect(h.tabs[0]).toMatchObject({ workspaceId: "ws-1", input: { background: false, metadata: { botwise: { botId: bot.id, source: "env", thread: "slack:T1:C1:1.1" } } } });
});

it("starts a delegated task as a tab in the target bot's chats workspace, linked to its parent", async () => {
  const source = await scout();
  const target = await bots.save({ name: "Writer", purpose: "Write", provider: "claude", model: "opus", modeId: null, enabled: true, cwd: root });
  const h = host();
  const parent = { id: "parent", provider: "claude", cwd: root, workspaceId: "elsewhere", parentAgentId: null, title: null, background: false, metadata: { botwise: { botId: source.id, source: "app" } } };
  await new DelegationStore(bots).start(h.paseo as never, parent, { target: target.id, task: "Review this", title: "Review" });
  expect(h.topLevel).not.toHaveBeenCalled();
  expect(h.workspaces[0].input).toMatchObject({ metadata: { botwise: { botId: target.id, chats: true } } });
  expect(h.tabs[0].input).toMatchObject({ parent: "parent", background: false, prompt: "Review this" });
});

it("starts a code worker as a tab in its own hidden worktree workspace, linked to its parent", async () => {
  const bot = await scout();
  const items = new ItemStore(bots);
  await items.add(bot.id, { title: "Fix tap", chatId: "parent" });
  const h = host();
  const parent = { id: "parent", provider: "claude", cwd: "/repo", workspaceId: "owner", parentAgentId: null, title: null, background: false, metadata: { botwise: { botId: bot.id, source: "app" } } };
  await new WorkerStore(bots, items).start(h.paseo as never, parent as never, { item: 1, title: "Fix tap", prompt: "Fix it", branch: "fix-tap" });
  expect(h.topLevel).not.toHaveBeenCalled();
  expect(h.workspaces[0].input).toMatchObject({ source: { kind: "worktree", cwd: "/repo", action: "branch-off", branchName: "fix-tap" }, background: true, metadata: { botwise: { botId: bot.id } } });
  expect(h.tabs[0].input).toMatchObject({ parent: "parent", background: false, prompt: "Fix it" });
  expect(h.tabs[0].input.worktree).toBeUndefined();
});

it("pins and renames a tab run under its automation, and a background run under its own chat", async () => {
  const { chatPrefsRpc } = await import("../shared/bots");
  const { ChatPrefs } = await import("./chat-prefs");
  const bot = await scout();
  const agents: Record<string, { metadata: unknown; background: boolean }> = {
    tab: { metadata: { botwise: { botId: bot.id, automation: "weekly-build" } }, background: false },
    hidden: { metadata: { botwise: { botId: bot.id, automation: "weekly-build" } }, background: true },
  };
  const paseo = { agents: { ref: (id: string) => ({ refresh: async () => ({ agent: { id, ...agents[id] } }) }) } };
  const handlers = new Map<string, Function>();
  registerRpcs({ handle: (contract: { name: string }, handler: Function) => { handlers.set(contract.name, handler); return () => {}; } } as never, { getStore: async () => bots, getStores: async () => ({ bots }), connect: () => {}, afterAnswer: async () => {} } as never);
  await handlers.get(chatPrefsRpc.name)!({ agentId: "tab", pinned: true, title: "Build report" }, { paseo });
  await handlers.get(chatPrefsRpc.name)!({ agentId: "hidden", pinned: true }, { paseo });
  const saved = await new ChatPrefs(bots, join(root, "chats.json")).read();
  expect(Object.keys(saved).sort()).toEqual(["automation:weekly-build", "hidden"]);
  expect(saved["automation:weekly-build"]).toMatchObject({ title: "Build report", pinnedAt: expect.any(String) });
});

it("moves an older single-run pin to the automation's row when the row is pinned, ignoring ids that are not its runs", async () => {
  const { chatPrefsRpc } = await import("../shared/bots");
  const { ChatPrefs } = await import("./chat-prefs");
  const bot = await scout();
  const prefs = new ChatPrefs(bots, join(root, "chats.json"));
  await prefs.pin("dec-14", true, new Date("2026-12-14T00:00:00Z"));
  await prefs.pin("unrelated", true, new Date("2026-12-14T00:00:00Z"));
  const run = { metadata: { botwise: { botId: bot.id, automation: "weekly-build" } }, background: false };
  const agents: Record<string, unknown> = { "dec-21": run, "dec-14": run, unrelated: { metadata: { botwise: { botId: bot.id } }, background: false } };
  const paseo = { agents: { ref: (id: string) => ({ refresh: async () => (agents[id] ? { agent: { id, ...(agents[id] as object) } } : null) }) } };
  const handlers = new Map<string, Function>();
  registerRpcs({ handle: (contract: { name: string }, handler: Function) => { handlers.set(contract.name, handler); return () => {}; } } as never, { getStore: async () => bots, getStores: async () => ({ bots }), connect: () => {}, afterAnswer: async () => {} } as never);
  await handlers.get(chatPrefsRpc.name)!({ agentId: "dec-21", pinned: false, runIds: ["dec-21", "dec-14", "unrelated"] }, { paseo });
  expect(Object.keys(await prefs.read()).sort()).toEqual(["unrelated"]);
});
