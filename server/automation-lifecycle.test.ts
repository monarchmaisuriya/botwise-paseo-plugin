import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import contribute from "../index.server";
import { BotStore } from "./store";
import { AutomationStore } from "./automations";
import { automationActionRpc } from "../shared/bots";

it("opens an automation's workspace in its resolved child folder", async () => {
  data.root = await mkdtemp(join(tmpdir(), "botwise-folder-lifecycle-"));
  const bots = new BotStore(data.root), automations = new AutomationStore(bots);
  const bot = await bots.save({ name: "Folder", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true });
  await mkdir(join(bot.cwd, "research"));
  const automation = await automations.create(bot.id, { name: "Read", prompt: "Read dummy data", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "workspace", folder: "research", active: false });
  const rpcs = new Map<string, Function>();
  const createWorkspace = vi.fn(async () => ({ id: "own" }));
  const createTab = vi.fn(async (input: { agentId: string }) => ({ id: input.agentId }));
  cleanup = contribute({ handle: (contract: { name: string }, handler: Function) => { rpcs.set(contract.name, handler); return () => {}; }, addHook: () => () => {}, notifications: { send: async () => {} } } as never);
  await rpcs.get(automationActionRpc.name)!({ botId: bot.id, id: automation.id, action: "run" }, { paseo: { workspaces: { create: createWorkspace, ref: () => ({ refresh: async () => null, agents: { create: createTab } }) } } });
  expect(createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ source: { kind: "directory", path: await realpath(join(bot.cwd, "research")) }, background: true }));
  expect(createTab).toHaveBeenCalledOnce();
});

it("records a missing folder as a known failed run without starting an agent", async () => {
  data.root = await mkdtemp(join(tmpdir(), "botwise-folder-refusal-"));
  const bots = new BotStore(data.root), automations = new AutomationStore(bots);
  const bot = await bots.save({ name: "Folder", purpose: "Synthetic", provider: "claude", model: "test", modeId: null, enabled: true });
  const automation = await automations.create(bot.id, { name: "Read", prompt: "Read dummy data", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "workspace", folder: "missing", active: false });
  const rpcs = new Map<string, Function>();
  const create = vi.fn(), notify = vi.fn(async () => ({ status: "sent" }));
  cleanup = contribute({ handle: (contract: { name: string }, handler: Function) => { rpcs.set(contract.name, handler); return () => {}; }, addHook: () => () => {}, notifications: { send: notify } } as never);
  await expect(rpcs.get(automationActionRpc.name)!({ botId: bot.id, id: automation.id, action: "run" }, { paseo: { agents: { create } } })).rejects.toThrow("Nothing was started");
  expect(create).not.toHaveBeenCalled();
  expect((await automations.list(bot.id))[0].runs[0]).toMatchObject({ outcome: "failed", phase: "ended", note: expect.stringContaining("Nothing was started") });
  expect(notify).toHaveBeenCalled();
});

const data = vi.hoisted(() => ({ root: "" }));
vi.mock("./paseo-home", () => ({ resolveDataRoot: async () => data.root }));
let cleanup: (() => void | Promise<void>) | undefined;
// Cleanup is awaited before the data folder goes: stopping services still reads it.
afterEach(async () => { await cleanup?.(); if (data.root) await rm(data.root, { recursive: true, force: true }); });

it("routes Run now through a visible tab in the automation's own workspace and completes without Home delivery", async () => {
  data.root = await mkdtemp(join(tmpdir(), "botwise-week-lifecycle-"));
  const bots = new BotStore(data.root), automations = new AutomationStore(bots);
  const bot = await bots.save({ name: "Scout", purpose: "Synthetic test", provider: "claude", model: "test", modeId: null, enabled: true });
  const automation = await automations.create(bot.id, { name: "Tech radar", prompt: "Summarize", schedule: { kind: "weekly", time: "09:00", day: 1, cron: "", timezone: "Asia/Kolkata" }, runIn: "workspace", active: false });
  const hooks = new Map<string, Function>(), rpcs = new Map<string, Function>();
  const created: Record<string, unknown>[] = [];
  const send = vi.fn(async () => {}), topLevelCreate = vi.fn();
  const paseo = { agents: { list: async () => ({ entries: [], pageInfo: { hasMore: false } }), create: topLevelCreate }, workspaces: {
    create: async () => ({ id: "own" }),
    ref: () => ({ refresh: async () => null, agents: { create: async (input: Record<string, unknown>) => {
      created.push(input);
      const agent = { id: input.agentId, metadata: input.metadata, background: false, title: input.title };
      await hooks.get("agent.turn.before")!({ agent, turnId: "weekly-turn" }, { paseo });
      await hooks.get("agent.turn.after")!({ agent, turnId: "weekly-turn", outcome: { kind: "completed" } }, { paseo });
      return { id: input.agentId };
    } } }),
  } };
  const server = { handle: (contract: { name: string }, handler: Function) => { rpcs.set(contract.name, handler); return () => {}; }, addHook: (name: string, handler: Function) => { hooks.set(name, handler); return () => {}; }, notifications: { send } };
  cleanup = contribute(server as never);
  await rpcs.get(automationActionRpc.name)!({ botId: bot.id, id: automation.id, action: "run" }, { paseo });
  expect(created).toHaveLength(1);
  expect(created[0]).toMatchObject({ background: false, metadata: { botwise: { botId: bot.id, automation: automation.id } } });
  expect(created[0].prompt).toMatch(/^Tech radar · [A-Z][a-z]{2} \d{1,2}, \d{2}:\d{2}$/);
  expect(created[0].title).toBe(created[0].prompt);
  expect((created[0].config as { systemPrompt: string }).systemPrompt).toContain("Its task was:\nSummarize");
  expect((await bots.get(bot.id)).automationWorkspaces).toEqual({ [automation.id]: "own" });
  expect((created[0].metadata as { botwise: Record<string, unknown> }).botwise.deliver).toBeUndefined();
  expect(topLevelCreate).not.toHaveBeenCalled();
  expect((await bots.get(bot.id)).homeChatId).toBeNull();
  expect((await automations.list(bot.id))[0].runs[0]).toMatchObject({ outcome: "succeeded" });
});

it("wires background launch and concurrent completion into one Home report without an archived unread result", async () => {
  data.root = await mkdtemp(join(tmpdir(), "botwise-lifecycle-"));
  const bots = new BotStore(data.root), automations = new AutomationStore(bots);
  const bot = await bots.save({ name: "Report", purpose: "Synthetic test", provider: "claude", model: "test", modeId: null, enabled: true });
  const automation = await automations.create(bot.id, { name: "Digest", prompt: "Summarize", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "background", active: false });
  const hooks = new Map<string, Function>(), rpcs = new Map<string, Function>();
  let launched: Record<string, unknown> | undefined;
  let completed!: () => void;
  const finished = new Promise<void>((resolve) => { completed = resolve; });
  const send = vi.fn(async () => {}), archive = vi.fn(async () => {});
  const paseo = { agents: {
    list: async () => ({ entries: [], pageInfo: { hasMore: false } }),
    ref: () => ({ timeline: { refetch: async () => ({ entries: [{ turnId: "turn", item: { type: "assistant_message", text: "Final report" } }] }) }, send, archive }),
    create: async (input: Record<string, unknown>) => {
      if ((input.metadata as { botwise?: { home?: boolean } })?.botwise?.home) return { id: input.agentId };
      launched = input;
      const agent = { id: input.agentId, metadata: input.metadata, background: true, title: "Digest" };
      await hooks.get("agent.turn.before")!({ agent, turnId: "turn" }, { paseo });
      await Promise.all([hooks.get("agent.turn.after")!({ agent, turnId: "turn", outcome: { kind: "completed" } }, { paseo }), hooks.get("agent.turn.after")!({ agent, turnId: "turn", outcome: { kind: "completed" } }, { paseo })]);
      completed();
      return { id: input.agentId };
    },
  } };
  const server = { handle: (contract: { name: string }, handler: Function) => { rpcs.set(contract.name, handler); return () => {}; }, addHook: (name: string, handler: Function) => { hooks.set(name, handler); return () => {}; }, notifications: { send: async () => {} } };
  cleanup = contribute(server as never);
  await rpcs.get(automationActionRpc.name)!({ botId: bot.id, id: automation.id, action: "run" }, { paseo });
  await finished;
  expect(launched).toMatchObject({ background: true, cwd: await realpath(bot.cwd), config: { provider: "claude/test", systemPrompt: expect.stringContaining("Its task was:\nSummarize") }, metadata: { botwise: { botId: bot.id, deliver: "home" } } });
  expect(launched!.prompt).toMatch(/^Digest · /);
  expect(launched!.prompt).not.toContain("Summarize");
  expect(send).toHaveBeenCalledOnce();
  expect(archive).toHaveBeenCalledOnce();
  expect((await automations.list(bot.id))[0].runs[0]).toMatchObject({ outcome: "succeeded", delivery: "sent" });
  expect((await bots.get(bot.id)).unreadResult).toBeNull();
});
