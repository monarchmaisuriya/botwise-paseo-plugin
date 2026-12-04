import { expect, it, vi } from "vitest";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { ensureHomeChat, queueHomePrompt } from "./rpc-home";
import type { Services } from "./rpc";
import type { Bot } from "../shared/bots";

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
  const create = vi.fn(() => new Promise<{ id: string }>((resolve) => { created = resolve; }));
  const send = vi.fn(async () => {});
  const services = { getStores: async () => ({ bots: { get: async () => bot, mark: async (_id: string, patch: Partial<Bot>) => Object.assign(bot, patch) } }) } as unknown as Services;
  const paseo = { agents: { create, ref: () => ({ refresh: async () => ({ agent: { archivedAt: null } }), send }) } } as unknown as PluginHandlerContext["paseo"];
  const first = ensureHomeChat(services, paseo, bot);
  const second = ensureHomeChat(services, paseo, bot, "follow up");
  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(send).not.toHaveBeenCalled();
  created({ id: "new-home" });
  await expect(first).resolves.toBe("new-home");
  await expect(second).resolves.toBe("new-home");
  expect(create).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith("follow up", { activeTurnBehavior: "queue" });
});
