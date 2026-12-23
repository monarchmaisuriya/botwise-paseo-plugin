import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginHandlerContext, PluginHookAgent } from "@getpaseo/plugin/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_METADATA_KEY } from "../shared/bots";
import { MAX_CLOSED_KEPT } from "../shared/items";
import { ItemStore } from "./items";
import { BotStore } from "./store";
import { WorkerStore, workerRevision } from "./workers";
import { withWorkspaces } from "./test-host";

type Paseo = PluginHandlerContext["paseo"];
type CreateInput = Parameters<Paseo["agents"]["create"]>[0];
const profile = { name: "Scout", purpose: "Triage bugs", provider: "codex", model: "gpt-6-luna", modeId: null, cwd: "/scratch/repo", enabled: true };
const spec = { item: 1, title: "Fix tap", prompt: "Fix the tap and test it", branch: "fix-tap" };
let root: string;
let bots: BotStore;
let items: ItemStore;
let workers: WorkerStore;
let botId: string;
let agent: PluginHookAgent;

function native(create = vi.fn(async (input: CreateInput) => ({ id: input.agentId! })), refresh = vi.fn(async (): Promise<unknown> => null)) {
  const archive = vi.fn();
  const reload = vi.fn();
  const send = vi.fn();
  const ref = vi.fn((_id: string) => ({ refresh, archive, reload, send }));
  const waitForReady = vi.fn(async () => ({ entries: [{ provider: "codex", modes: [{ id: "auto" }, { id: "auto-review" }] }, { provider: "claude", modes: [{ id: "default" }, { id: "auto" }] }] }));
  return { paseo: withWorkspaces({ agents: { create, ref }, providers: { waitForReady } }) as unknown as Paseo, create, ref, refresh, archive, reload, send };
}

function child(input: CreateInput): PluginHookAgent {
  return { id: input.agentId!, metadata: input.metadata, cwd: "/scratch/worktree", title: input.title } as PluginHookAgent;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T00:00:00Z"));
  root = await mkdtemp(join(tmpdir(), "botwise-workers-"));
  bots = new BotStore(root);
  items = new ItemStore(bots);
  workers = new WorkerStore(bots, items);
  botId = (await bots.save(profile)).id;
  agent = { id: "parent-agent", title: "Owner chat", cwd: "/scratch/repo", workspaceId: "owner-workspace", parentAgentId: null, provider: "codex", background: false, metadata: { [BOT_METADATA_KEY]: { botId, source: "app" } } };
  await items.add(botId, { title: "Fix tap", chatId: agent.id });
});
afterEach(async () => { vi.useRealTimers(); await rm(root, { recursive: true, force: true }); });

describe("WorkerStore", () => {
  it("saves stable identity before create and atomically links its receipt", async () => {
    const create = vi.fn(async (input: CreateInput) => {
      const item = await new ItemStore(new BotStore(root)).get(botId, 1);
      expect(item.workers).toHaveLength(1);
      expect(item.workers![0]).toMatchObject({ phase: "creating", agentId: input.agentId, parentAgentId: "parent-agent", branch: "fix-tap", prompt: spec.prompt });
      expect(input.idempotencyKey).toBe(`botwise-worker:${item.workers![0].id}`);
      expect(input.clientMessageId).toBe(`botwise-worker:${item.workers![0].id}:initial`);
      // This mutation would deadlock if creation still held the store's queue.
      await items.comment(botId, 1, "Creation is outside the queue", "owner");
      return { id: input.agentId! };
    });
    const result = await workers.start(withWorkspaces({ agents: { create }, providers: native().paseo.providers }) as unknown as Paseo, agent, spec);
    expect(result.phase).toBe("linked");
    expect(await items.get(botId, 1)).toMatchObject({ status: "working", links: [{ kind: "worker", ref: result.agentId, title: "Fix tap" }], workers: [{ id: result.id, phase: "linked" }] });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("keeps a canceled item closed when creation returns late", async () => {
    const host = native(vi.fn(async (input: CreateInput) => {
      await items.set(botId, 1, { status: "canceled", reason: "Not needed" }, "owner");
      return { id: input.agentId! };
    }));
    const row = await workers.start(host.paseo, agent, spec);
    expect(await items.get(botId, 1)).toMatchObject({ status: "canceled", closeNote: "Not needed", workers: [{ phase: "linked", agentId: row.agentId }], links: [{ kind: "worker", ref: row.agentId }] });
    expect(host.archive).not.toHaveBeenCalled();
    expect(host.reload).not.toHaveBeenCalled();
    expect(host.send).not.toHaveBeenCalled();
  });

  it.each(["done", "waiting", "needs_you"] as const)("does not replace %s status when creation returns late", async (status) => {
    const host = native(vi.fn(async (input: CreateInput) => {
      await items.set(botId, 1, { status, wait: "Waiting on review" }, "owner");
      return { id: input.agentId! };
    }));
    await workers.start(host.paseo, agent, spec);
    expect((await items.get(botId, 1)).status).toBe(status);
  });

  it("preserves early completion and ignores duplicate or unrelated hooks", async () => {
    const host = native(vi.fn(async (input: CreateInput) => {
      await workers.finish(child(input), { kind: "completed" }, "turn-1");
      return { id: input.agentId! };
    }));
    const row = await workers.start(host.paseo, agent, spec);
    expect(row).toMatchObject({ phase: "ended", note: "Worker turn finished; deliverable not verified. The native agent may run again." });
    const worker = child(host.create.mock.calls[0][0]);
    const before = workerRevision((await items.get(botId, 1)).workers![0]);
    await workers.finish(worker, { kind: "failed", error: { message: "late duplicate" } });
    await workers.finish({ ...worker, id: "unrelated-agent" }, { kind: "completed" });
    expect(workerRevision((await items.get(botId, 1)).workers![0])).toBe(before);
    expect((await items.get(botId, 1)).links).toHaveLength(1);
  });

  it("keeps early completion terminal even when the creation response is lost", async () => {
    const host = native(vi.fn(async (input: CreateInput) => {
      await workers.finish(child(input), { kind: "failed", error: { message: "test failed" } });
      throw new Error("response lost");
    }));
    await expect(workers.start(host.paseo, agent, spec)).rejects.toThrow("response lost");
    expect((await items.get(botId, 1)).workers![0]).toMatchObject({ phase: "ended", note: "Worker turn ended (failed): test failed" });
  });

  it.each([{ automation: "a1", automationRunAt: "t" }, { delegationId: "d1" }, { deliver: "home" }] as Array<Record<string, string>>)("rejects workers from a chat the owner did not start (%o)", async (fields) => {
    const host = native();
    await expect(workers.start(host.paseo, { ...agent, metadata: { [BOT_METADATA_KEY]: { botId, source: "app", ...fields } } }, spec)).rejects.toThrow("owner-started");
    expect(host.create).not.toHaveBeenCalled();
  });

  it.each(["env", "worker", "look", "tidy"])("rejects %s sources before reserving or calling the host", async (source) => {
    const host = native();
    await expect(workers.start(host.paseo, { ...agent, metadata: { [BOT_METADATA_KEY]: { botId, source } } }, spec)).rejects.toThrow("owner-started");
    expect((await items.get(botId, 1)).workers).toBeUndefined();
    expect(host.create).not.toHaveBeenCalled();
  });

  it("rejects paused bots and closed items before host effects", async () => {
    const host = native();
    await bots.save({ ...profile, id: botId, enabled: false });
    await expect(workers.start(host.paseo, agent, spec)).rejects.toThrow("paused");
    await bots.save({ ...profile, id: botId });
    await items.set(botId, 1, { status: "done" }, "owner");
    await expect(workers.start(host.paseo, agent, spec)).rejects.toThrow("closed");
    expect(host.create).not.toHaveBeenCalled();
  });

  it.each([{ title: " " }, { prompt: "\t" }, { item: 0 }, { branch: "bad branch" }, { base: " " }])("rejects malformed creation specs %j without reserving", async (input) => {
    const host = native();
    const path = join(bots.dir(botId), "items.json");
    const before = await readFile(path, "utf8");
    await expect(workers.start(host.paseo, agent, { ...spec, ...input })).rejects.toThrow();
    expect(await readFile(path, "utf8")).toBe(before);
    expect(host.create).not.toHaveBeenCalled();
  });

  it("admits at most eight racing workers on one item and preserves distinct explicit starts", async () => {
    const host = native();
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => workers.start(host.paseo, agent, spec)));
    expect(results.filter((row) => row.status === "fulfilled")).toHaveLength(8);
    expect(results.filter((row) => row.status === "rejected")).toHaveLength(4);
    const saved = (await items.get(botId, 1)).workers!;
    expect(saved).toHaveLength(8);
    expect(new Set(saved.map((row) => row.id)).size).toBe(8);
    expect(new Set(saved.map((row) => row.agentId)).size).toBe(8);
    expect(host.create).toHaveBeenCalledTimes(8);
  });

  it("admits at most 32 racing workers across the bot's items", async () => {
    await Promise.all(Array.from({ length: 4 }, () => items.add(botId, { title: "Other work", chatId: agent.id })));
    const host = native();
    const results = await Promise.allSettled(Array.from({ length: 40 }, (_, index) => workers.start(host.paseo, agent, { ...spec, item: (index % 5) + 1 })));
    expect(results.filter((row) => row.status === "fulfilled")).toHaveLength(32);
    expect(results.filter((row) => row.status === "rejected")).toHaveLength(8);
    expect((await items.list(botId)).flatMap((item) => item.workers ?? [])).toHaveLength(32);
    expect(host.create).toHaveBeenCalledTimes(32);
  });

  it("recovers interrupted tracking as unknown without replay and fetches only the exact desired identity", async () => {
    const host = native(vi.fn(async () => { throw new Error("accepted response lost"); }));
    await expect(workers.start(host.paseo, agent, spec)).rejects.toThrow("accepted response lost");
    const saved = (await items.get(botId, 1)).workers![0];
    const reopened = new WorkerStore(new BotStore(root), new ItemStore(new BotStore(root)));
    await reopened.recover(botId);
    const observed = child(host.create.mock.calls[0][0]);
    host.refresh.mockResolvedValue({ agent: observed, project: null });
    expect(await reopened.reconcile(host.paseo, botId, 1, saved.id)).toMatchObject({ id: saved.id, agentId: saved.agentId, phase: "linked" });
    expect(host.ref).toHaveBeenCalledWith(saved.agentId);
    expect(host.create).toHaveBeenCalledTimes(1);
    expect(host.reload).not.toHaveBeenCalled();
    expect(host.archive).not.toHaveBeenCalled();
    expect(host.send).not.toHaveBeenCalled();
  });

  it("marks linked tracking unknown on restart and does not infer completion from a missing agent", async () => {
    const host = native();
    const row = await workers.start(host.paseo, agent, spec);
    await workers.recover(botId);
    expect((await items.get(botId, 1)).workers![0].phase).toBe("unknown");
    expect(await workers.reconcile(host.paseo, botId, 1, row.id)).toMatchObject({ phase: "unknown", agentId: row.agentId, endedAt: null });
    expect(host.create).toHaveBeenCalledTimes(1);
  });

  it("refuses native agents with another bot, parent, item, attempt or full identity", async () => {
    const host = native();
    const row = await workers.start(host.paseo, agent, spec);
    await workers.recover(botId);
    const original = child(host.create.mock.calls[0][0]);
    const otherBotId = (await bots.save({ ...profile, name: "Other" })).id;
    host.refresh.mockResolvedValue({ agent: { ...original, metadata: { [BOT_METADATA_KEY]: { botId: otherBotId, source: "worker", item: 1, workerAttemptId: row.id, workerParentAgentId: agent.id } } } });
    expect((await workers.reconcile(host.paseo, botId, 1, row.id)).phase).toBe("unknown");
    host.refresh.mockResolvedValue({ agent: { ...original, id: "different-id" } });
    expect((await workers.reconcile(host.paseo, botId, 1, row.id)).phase).toBe("unknown");
    await expect(workers.reconcile(host.paseo, otherBotId, 1, row.id)).rejects.toThrow("No item");
    expect(host.create).toHaveBeenCalledTimes(1);
  });

  it.each([{ workerParentAgentId: "other-parent" }, { workerAttemptId: "other-attempt" }, { item: 2 }, { source: "app" }])("rejects a native identity with mismatched metadata %j", async (override) => {
    const host = native();
    const row = await workers.start(host.paseo, agent, spec);
    await workers.recover(botId);
    const input = host.create.mock.calls[0][0];
    const metadata = { botId, source: "worker", item: 1, workerAttemptId: row.id, workerParentAgentId: agent.id, ...override };
    const outsider = { ...child(input), metadata: { [BOT_METADATA_KEY]: metadata } } as PluginHookAgent;
    host.refresh.mockResolvedValue({ agent: outsider });
    expect((await workers.reconcile(host.paseo, botId, 1, row.id)).phase).toBe("unknown");
    await workers.finish(outsider, { kind: "completed" });
    expect((await items.get(botId, 1)).workers![0].phase).toBe("unknown");
  });

  it("leaves saved uncertainty unchanged when a read-only host refresh is unavailable", async () => {
    const host = native();
    const row = await workers.start(host.paseo, agent, spec);
    await workers.recover(botId);
    const saved = (await items.get(botId, 1)).workers![0];
    host.refresh.mockRejectedValue(new Error("offline"));
    await expect(workers.reconcile(host.paseo, botId, 1, row.id)).rejects.toThrow("offline");
    expect((await items.get(botId, 1)).workers![0]).toEqual(saved);
    expect(host.create).toHaveBeenCalledTimes(1);
  });

  it("does not reconcile or finish acknowledged unknowns even if the native worker later exists", async () => {
    const host = native();
    const row = await workers.start(host.paseo, agent, spec);
    await workers.recover(botId);
    const saved = (await items.get(botId, 1)).workers![0];
    const acknowledged = await workers.acknowledge(botId, 1, row.id, workerRevision(saved), "Inspected");
    host.refresh.mockResolvedValue({ agent: child(host.create.mock.calls[0][0]) });
    expect(await workers.reconcile(host.paseo, botId, 1, row.id)).toEqual(acknowledged);
    expect(host.ref).not.toHaveBeenCalled();
  });

  it("retains the acknowledgement warning after a maximum-length uncertain error", async () => {
    const host = native(vi.fn(async () => { throw new Error("x".repeat(3_000)); }));
    await expect(workers.start(host.paseo, agent, spec)).rejects.toThrow();
    const saved = (await items.get(botId, 1)).workers![0];
    const result = await workers.acknowledge(botId, 1, saved.id, workerRevision(saved), "Reviewed");
    expect(result.note).toHaveLength(2_000);
    expect(result.note).toContain("execution may still exist");
    expect(result.phase).toBe("unknown");
  });

  it("releases only acknowledged unknown tracking capacity", async () => {
    const host = native();
    await Promise.all(Array.from({ length: 8 }, () => workers.start(host.paseo, agent, spec)));
    await workers.recover(botId);
    await expect(workers.start(host.paseo, agent, spec)).rejects.toThrow("8 active or unknown");
    const saved = (await items.get(botId, 1)).workers![0];
    await workers.acknowledge(botId, 1, saved.id, workerRevision(saved), "Inspected");
    await workers.start(host.paseo, agent, spec);
    expect((await items.get(botId, 1)).workers).toHaveLength(9);
    expect(host.create).toHaveBeenCalledTimes(9);
  });

  it("keeps an unknown attempt if the host returns a different native identity", async () => {
    const host = native(vi.fn(async () => ({ id: "wrong-agent" })));
    await expect(workers.start(host.paseo, agent, spec)).rejects.toThrow("different worker identity");
    expect((await items.get(botId, 1)).workers![0]).toMatchObject({ phase: "unknown", endedAt: null });
    expect((await items.get(botId, 1)).links).toEqual([]);
  });

  it("preserves legacy worker links without inventing tracking state", async () => {
    await items.link(botId, 1, [{ kind: "worker", ref: "legacy-native-id", title: "Legacy" }]);
    await workers.recover(botId);
    expect(await items.get(botId, 1)).toMatchObject({ links: [{ kind: "worker", ref: "legacy-native-id", title: "Legacy" }] });
    expect((await items.get(botId, 1)).workers).toBeUndefined();
  });

  it("acknowledges exact unknown revision without claiming stop or success and rejects stale, blank and foreign attempts", async () => {
    const host = native();
    const row = await workers.start(host.paseo, agent, spec);
    await workers.recover(botId);
    const unknown = (await items.get(botId, 1)).workers![0];
    await expect(workers.acknowledge(botId, 1, row.id, workerRevision(row), "Reviewed")).rejects.toThrow("changed");
    await expect(workers.acknowledge(botId, 1, row.id, workerRevision(unknown), " ")).rejects.toThrow();
    await items.add(botId, { title: "Other", chatId: null });
    await expect(workers.acknowledge(botId, 2, row.id, workerRevision(unknown), "Reviewed")).rejects.toThrow("does not belong");
    const acknowledged = await workers.acknowledge(botId, 1, row.id, workerRevision(unknown), "Inspected native agent");
    expect(acknowledged).toMatchObject({ phase: "unknown", agentId: row.agentId, endedAt: null, acknowledgementNote: "Inspected native agent" });
    expect(acknowledged.acknowledgedAt).not.toBeNull();
    expect(acknowledged.note).toContain("execution may still exist");
    await workers.finish(child(host.create.mock.calls[0][0]), { kind: "completed" });
    expect((await items.get(botId, 1)).workers![0]).toEqual(acknowledged);
    expect(host.archive).not.toHaveBeenCalled();
    expect(host.reload).not.toHaveBeenCalled();
  });

  it("keeps protected closed items beyond normal history and permits normal trimming only after acknowledgement", async () => {
    const host = native();
    const row = await workers.start(host.paseo, agent, spec);
    await items.set(botId, 1, { status: "done" }, "owner", new Date("2020-01-01T00:00:00Z"));
    const protectedItem = await items.get(botId, 1);
    const closed = Array.from({ length: MAX_CLOSED_KEPT + 2 }, (_, index) => ({ ...protectedItem, number: index + 2, workers: [], closedAt: "2026-01-01T00:00:00Z" }));
    await writeFile(join(bots.dir(botId), "items.json"), JSON.stringify({ counter: closed.length + 1, items: [protectedItem, ...closed] }));
    await items.add(botId, { title: "New", chatId: null });
    expect((await items.get(botId, 1)).workers![0].id).toBe(row.id);
    expect((await items.list(botId)).filter((item) => item.status === "done")).toHaveLength(MAX_CLOSED_KEPT + 1);
    await workers.recover(botId);
    const unknown = (await items.get(botId, 1)).workers![0];
    const receipt = await workers.acknowledge(botId, 1, row.id, workerRevision(unknown), "Reviewed; allow history expiry");
    expect(receipt.note).toContain("history may now expire");
    await expect(items.get(botId, 1)).rejects.toThrow("No item");
  });

  it("records evidence with store-owned provenance and clears it when requirements change or an item reopens", async () => {
    const evidence = { summary: "Tests checked", checks: [{ criterion: "Tap responds", result: "failed" as const, reference: null }] };
    const saved = await items.set(botId, 1, { status: "done", evidence }, "bot", new Date("2026-12-05T00:00:00Z"));
    expect(saved.evidence).toEqual({ ...evidence, source: "bot", recordedAt: "2026-12-05T00:00:00.000Z" });
    expect((await items.set(botId, 1, { status: "working" }, "owner")).evidence).toBeUndefined();
    await items.set(botId, 1, { evidence }, "owner");
    expect((await items.set(botId, 1, { doneMeans: "New requirement" }, "bot")).evidence).toBeUndefined();
    expect((await items.set(botId, 1, { description: "Changed", evidence }, "owner")).evidence?.source).toBe("owner");
  });

  it("rejects invalid evidence without changing bytes or accepting claimed owner provenance", async () => {
    const path = join(bots.dir(botId), "items.json");
    const before = await readFile(path, "utf8");
    await expect(items.set(botId, 1, { evidence: { summary: " ", checks: [] } }, "bot")).rejects.toThrow();
    expect(await readFile(path, "utf8")).toBe(before);
    const evidence = { summary: "Self report", checks: [], source: "owner", recordedAt: "claimed" };
    expect((await items.set(botId, 1, { evidence }, "bot")).evidence).toMatchObject({ source: "bot", recordedAt: "2026-12-05T00:00:00.000Z" });
  });
});

describe("worker-ended notice", () => {
  type Sent = { agentId: string; text: string; messageId: string };
  let sent: Sent[];
  let send: (agentId: string, text: string, messageId: string) => Promise<void>;
  let noticed: WorkerStore;

  beforeEach(() => {
    sent = [];
    send = vi.fn(async (agentId: string, text: string, messageId: string) => { sent.push({ agentId, text, messageId }); });
    // homeChat writes bot.json through the bot lock, as ensureHomeChat does, so a send inside the lock would hang.
    noticed = new WorkerStore(bots, items, { homeChat: async (bot) => { await bots.mark(bot.id, { homeChatId: "home-chat" }); return "home-chat"; }, send: (agentId, text, messageId) => send(agentId, text, messageId) });
  });

  async function started() {
    const host = native();
    const row = await noticed.start(host.paseo, agent, spec);
    return { row, worker: child(host.create.mock.calls[0][0]) };
  }

  it("sends one worker-ended notice to Home Chat", async () => {
    const { row, worker } = await started();
    await noticed.finish(worker, { kind: "completed" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ agentId: "home-chat", messageId: `botwise-worker:${row.id}` });
    expect(sent[0].text).toContain("#1 Fix tap");
    expect(sent[0].text).toContain("fix-tap");
    expect(sent[0].text).toContain("parent-agent");
    expect(sent[0].text).toContain("Deliverable not verified");
    expect((await items.get(botId, 1)).workers![0].notice).toEqual({ delivery: "sent", note: null });
  });

  it("does not resend when the finish hook repeats", async () => {
    const { worker } = await started();
    await noticed.finish(worker, { kind: "completed" });
    await noticed.finish(worker, { kind: "failed", error: { message: "late" } });
    expect(sent).toHaveLength(1);
  });

  it("notice names a failed outcome", async () => {
    const { worker } = await started();
    await noticed.finish(worker, { kind: "failed", error: { message: "tests broke" } });
    expect(sent[0].text).toContain("failed: tests broke");
  });

  it("skips when wakeOnEvents is off", async () => {
    await bots.patch(botId, { wakeOnEvents: false });
    const { worker } = await started();
    await noticed.finish(worker, { kind: "completed" });
    expect(sent).toHaveLength(0);
    expect((await items.get(botId, 1)).workers![0].notice).toBeUndefined();
  });

  it("skips a paused bot", async () => {
    const { worker } = await started();
    await bots.patch(botId, { enabled: false });
    await noticed.finish(worker, { kind: "completed" });
    expect(sent).toHaveLength(0);
    expect((await items.get(botId, 1)).workers![0].notice).toEqual({ delivery: "failed", note: "Bot paused; notice not sent." });
  });

  it("records failed delivery without retry", async () => {
    const { worker } = await started();
    send = vi.fn(async () => { throw new Error("socket closed"); });
    await noticed.finish(worker, { kind: "completed" });
    await noticed.finish(worker, { kind: "completed" });
    expect(send).toHaveBeenCalledTimes(1);
    expect((await items.get(botId, 1)).workers![0].notice).toEqual({ delivery: "uncertain", note: "Notice delivery uncertain: socket closed" });
  });

  it("recover marks sending notices uncertain", async () => {
    const { row } = await started();
    await items.changeWorker(botId, 1, (item) => { const saved = item.workers!.find((entry) => entry.id === row.id)!; saved.phase = "ended"; saved.notice = { delivery: "sending", note: null }; });
    await noticed.recover(botId);
    expect((await items.get(botId, 1)).workers![0].notice).toEqual({ delivery: "uncertain", note: "Notice delivery was interrupted; it has not been resent." });
  });

  it("old bot file defaults wakeOnEvents on", async () => {
    const path = join(bots.dir(botId), "bot.json");
    const raw = JSON.parse(await readFile(path, "utf8"));
    delete raw.wakeOnEvents;
    await writeFile(path, JSON.stringify(raw));
    expect((await bots.get(botId)).wakeOnEvents).toBe(true);
  });

  it("sends nothing for an unrelated agent's end", async () => {
    const { worker } = await started();
    await noticed.finish({ ...worker, id: "unrelated-agent" }, { kind: "completed" });
    expect(sent).toHaveLength(0);
  });
});

describe("worker mode", () => {
  it("starts workers of a fast bot in the provider's fast mode", async () => {
    const host = native();
    await workers.start(host.paseo, agent, spec);
    expect(host.create.mock.calls[0][0].config).toMatchObject({ provider: "codex/gpt-6-luna", modeId: "auto-review" });
  });

  it("starts workers with the chat settings when worker mode is chat", async () => {
    await bots.patch(botId, { workerMode: { kind: "chat" } });
    const host = native();
    await workers.start(host.paseo, agent, spec);
    expect(host.create.mock.calls[0][0].config).toEqual({ provider: "codex/gpt-6-luna" });
  });

  it("fails before reserving a worker when the host lacks the fast mode", async () => {
    const host = native();
    (host.paseo.providers.waitForReady as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ entries: [{ provider: "codex", modes: [{ id: "auto" }] }] });
    await expect(workers.start(host.paseo, agent, spec)).rejects.toThrow("Worker mode");
    expect(host.create).not.toHaveBeenCalled();
    expect((await items.get(botId, 1)).workers).toBeUndefined();
  });
});
