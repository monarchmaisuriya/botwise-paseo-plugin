import { expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { ensureHomeChat, queueHomePrompt, registerHomeRpcs } from "./rpc-home";
import type { Services } from "./rpc";
import type { Bot } from "../shared/bots";
import { workerAcknowledgeRpc } from "../shared/bots";
import { BotStore } from "./store";
import { ItemStore } from "./items";
import { WorkerStore } from "./workers";
import { MAX_CLOSED_KEPT } from "../shared/items";
import { withWorkspaces } from "./test-host";

it("returns a committed acknowledgement receipt when closed-item history expires", async () => {
  const root = await mkdtemp(join(tmpdir(), "botwise-ack-rpc-"));
  try {
    const bots = new BotStore(root), items = new ItemStore(bots);
    const bot = await bots.save({ name: "Fixture", purpose: "Check", provider: "claude", model: "test", modeId: null, enabled: true });
    await items.add(bot.id, { title: "Old", chatId: "parent" });
    const workers = new WorkerStore(bots, items);
    const parent = { id: "parent", provider: "claude", cwd: root, title: "Fixture", workspaceId: null, parentAgentId: null, background: false, metadata: { botwise: { botId: bot.id, source: "app" } } };
    const paseo = withWorkspaces({ agents: { create: async (input: { agentId: string }) => ({ id: input.agentId }) }, providers: { waitForReady: async () => ({ entries: [{ provider: "claude", modes: [{ id: "auto" }] }] }) } });
    const attempt = await workers.start(paseo as never, parent as never, { item: 1, title: "Work", prompt: "Check", branch: "fixture" });
    await items.set(bot.id, 1, { status: "done" }, "owner", new Date("2020-01-01"));
    const old = await items.get(bot.id, 1);
    const closed = Array.from({ length: MAX_CLOSED_KEPT + 1 }, (_, index) => ({ ...old, number: index + 2, workers: [], closedAt: "2026-01-01T00:00:00Z" }));
    await writeFile(join(bots.dir(bot.id), "items.json"), JSON.stringify({ counter: closed.length + 1, items: [old, ...closed] }));
    await workers.recover(bot.id);
    const snapshot = (await items.get(bot.id, 1)).workers![0];
    const handlers = new Map<string, Function>();
    registerHomeRpcs({ handle: (contract: { name: string }, handler: Function) => handlers.set(contract.name, handler) } as never, { getStores: async () => ({ bots, items }), connect: () => {} } as never);
    await expect(handlers.get(workerAcknowledgeRpc.name)!({ botId: bot.id, item: 1, attempt: attempt.id, expected: JSON.stringify(snapshot), note: "Inspected; release tracking" }, { paseo })).resolves.toEqual({ acknowledged: true });
    await expect(items.get(bot.id, 1)).rejects.toThrow("No item");
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("retains an uncertain Home identity after a lost create response without creating again", async () => {
  const bot = { id: "uncertain-home", name: "Bot", enabled: true, cwd: "/synthetic", provider: "claude", model: "synthetic", providerOptions: {}, homeChatId: null } as unknown as Bot;
  const create = vi.fn(async () => { throw new Error("create response lost"); });
  const services = { getStores: async () => ({ bots: { get: async () => bot, mark: async (_id: string, patch: Partial<Bot>) => Object.assign(bot, patch) } }) } as unknown as Services;
  const paseo = { agents: { create, ref: () => ({ refresh: async () => null }) } } as unknown as PluginHandlerContext["paseo"];
  await expect(ensureHomeChat(services, paseo, bot, "work")).rejects.toThrow("create response lost");
  await expect(ensureHomeChat(services, paseo, bot, "work")).rejects.toThrow("uncertain");
  expect(create).toHaveBeenCalledOnce();
});

it("keeps initial Home handoff uncertainty after exact identity recovery and repeated prompts", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const bot = { id: "recover-home", name: "Bot", enabled: true, homeChatId: null, homeCreation: { agentId: id, state: "unknown", at: "now" } } as unknown as Bot;
  const send = vi.fn(async () => {});
  const services = { getStores: async () => ({ bots: { get: async () => bot, mark: async (_id: string, patch: Partial<Bot>) => Object.assign(bot, patch) } }) } as unknown as Services;
  const paseo = { agents: { ref: () => ({ refresh: async () => ({ agent: { id, archivedAt: null, metadata: { botwise: { botId: bot.id, home: true } } } }), send }) } } as unknown as PluginHandlerContext["paseo"];
  await expect(ensureHomeChat(services, paseo, bot, "original work")).rejects.toThrow("uncertain");
  await expect(ensureHomeChat(services, paseo, bot, "original work")).rejects.toThrow("uncertain");
  expect(bot.homeCreation?.agentId).toBe(id);
  expect(send).not.toHaveBeenCalled();
});

it("waits for daemon queue acceptance without waiting for the running turn", async () => {
  let accept!: () => void;
  const send = vi.fn(() => new Promise<void>((resolve) => { accept = resolve; }));
  const waitForFinish = vi.fn();
  const paseo = { agents: { ref: () => ({ send, waitForFinish }) } } as unknown as PluginHandlerContext["paseo"];
  let accepted = false;
  const pending = queueHomePrompt(paseo, "chat", "follow up").then(() => { accepted = true; });
  expect(send).toHaveBeenCalledWith("follow up", { activeTurnBehavior: "queue" });
  expect(waitForFinish).not.toHaveBeenCalled();
  expect(accepted).toBe(false);
  accept();
  await pending;
  expect(accepted).toBe(true);
});

it("propagates rejected acceptance without retrying", async () => {
  const send = vi.fn(async () => { throw new Error("connection outcome unknown"); });
  const paseo = { agents: { ref: () => ({ send }) } } as unknown as PluginHandlerContext["paseo"];
  await expect(queueHomePrompt(paseo, "chat", "follow up")).rejects.toThrow("connection outcome unknown");
  expect(send).toHaveBeenCalledOnce();
});

it("keeps the Home Chat caller pending until queue acceptance and propagates rejection", async () => {
  const bot = { id: "caller-contract", name: "Bot", enabled: true, homeChatId: "existing" } as Bot;
  const services = { getStores: async () => ({ bots: { get: async () => bot } }) } as unknown as Services;
  let reject!: (error: Error) => void;
  const send = vi.fn(() => new Promise<void>((_resolve, fail) => { reject = fail; }));
  const paseo = { agents: { ref: () => ({ refresh: async () => ({ agent: { archivedAt: null } }), send }) } } as unknown as PluginHandlerContext["paseo"];
  let settled = false;
  const pending = ensureHomeChat(services, paseo, bot, "follow up");
  void pending.then(() => { settled = true; }, () => { settled = true; });
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith("follow up", { activeTurnBehavior: "queue" }));
  expect(settled).toBe(false);
  reject(new Error("acceptance unknown"));
  await expect(pending).rejects.toThrow("acceptance unknown");
  expect(send).toHaveBeenCalledOnce();
});

it("refuses a paused bot before sending a Home Chat prompt", async () => {
  const bot = { id: "paused-contract", name: "Bot", enabled: false, homeChatId: "existing" } as Bot;
  const services = { getStores: async () => ({ bots: { get: async () => bot } }) } as unknown as Services;
  const send = vi.fn();
  const paseo = { agents: { ref: () => ({ send }) } } as unknown as PluginHandlerContext["paseo"];
  await expect(ensureHomeChat(services, paseo, bot, "follow up")).rejects.toThrow("paused");
  expect(send).not.toHaveBeenCalled();
});

it("serializes concurrent Home Chat creation and reuses the accepted chat", async () => {
  const bot = { id: "concurrent-home", name: "Bot", enabled: true, cwd: "/synthetic", provider: "claude", model: "synthetic", providerOptions: {}, homeChatId: null } as unknown as Bot;
  let created!: (value: { id: string }) => void;
  const create = vi.fn((_input: { agentId: string }) => new Promise<{ id: string }>((resolve) => { created = resolve; }));
  const send = vi.fn(async () => {});
  const services = { getStores: async () => ({ bots: { get: async () => bot, mark: async (_id: string, patch: Partial<Bot>) => Object.assign(bot, patch) } }) } as unknown as Services;
  const paseo = { agents: { create, ref: () => ({ refresh: async () => ({ agent: { archivedAt: null } }), send }) } } as unknown as PluginHandlerContext["paseo"];
  const first = ensureHomeChat(services, paseo, bot);
  const second = ensureHomeChat(services, paseo, bot, "follow up");
  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(send).not.toHaveBeenCalled();
  const intendedId = create.mock.calls[0][0].agentId;
  created({ id: intendedId });
  await expect(first).resolves.toBe(intendedId);
  await expect(second).resolves.toBe(intendedId);
  expect(create).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith("follow up", { activeTurnBehavior: "queue" });
});
