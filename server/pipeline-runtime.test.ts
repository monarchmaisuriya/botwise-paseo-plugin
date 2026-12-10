import { describe, expect, it, vi } from "vitest";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { acknowledgeUnknown, createRun, markAttemptUnknown, reserveAttempt } from "./pipeline-engine";
import { pipelineDefinitionSchema } from "../shared/pipelines";
import { openPipelineAgent, PIPELINE_METADATA_KEY, PipelineNativeAdapter, pipelineAgentConfig } from "./pipeline-runtime";
import { PipelineRuntime } from "./pipeline-runtime";
import { PipelineStore } from "./pipeline-store";
import { BotStore } from "./store";
import { mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { stopPluginServices } from "./shutdown";

const runId = "10000000-0000-4000-8000-000000000001";
const attemptId = "20000000-0000-4000-8000-000000000001";
const botId = "review-abcdef";
function reserved() {
  const definition = pipelineDefinitionSchema.parse({ version: 1, id: runId, revision: 1, name: "Review", cwd: "/scratch", steps: [{ id: "review", title: "Review", kind: "agent", task: "Review code", botIds: [botId] }], budget: { maxConcurrent: 1, maxAttempts: 3, reservedTokens: 3000, reservedCostCents: 300 } });
  return reserveAttempt(createRun(definition, [{ botId, name: "Review", provider: "claude", model: "test", modeId: null, thinkingOptionId: null, providerOptions: {}, instructions: "Frozen instructions\nFrozen memory\nFrozen Skill" }], {}, "one", runId), "review", attemptId);
}
function request(agentId = attemptId): PluginSessionOpenRequest {
  return { agentId, provider: "claude", cwd: "/scratch", metadata: { [PIPELINE_METADATA_KEY]: { runId, attemptId } }, tools: [], appendSystemPrompt: ["Host"], purpose: "interactive", reason: "create" } as unknown as PluginSessionOpenRequest;
}

describe("workflow native open", () => {
  it("refuses interactive resume rather than using unverified saved runtime configuration", async () => {
    await expect(openPipelineAgent(async () => reserved(), { ...request(), reason: "resume" })).rejects.toThrow("reopen refused");
  });
  it("refuses plugin-refresh interactive reopen rather than changing frozen configuration", async () => {
    await expect(openPipelineAgent(async () => reserved(), { ...request(), reason: "refresh" })).rejects.toThrow("reopen refused");
  });
  it("uses only persisted frozen instructions and attaches no agent tools", async () => {
    const opened = await openPipelineAgent(async () => reserved(), request());
    expect(opened?.appendSystemPrompt).toEqual(["Host", "Frozen instructions\nFrozen memory\nFrozen Skill"]);
    expect(opened?.tools).toEqual([]);
  });
  it("rejects a forged native identity without supplying instructions", async () => {
    await expect(openPipelineAgent(async () => reserved(), request(runId))).rejects.toThrow("reserved attempt");
  });
  it("rejects a provider changed from the frozen bot snapshot", async () => {
    await expect(openPipelineAgent(async () => reserved(), { ...request(), provider: "codex" })).rejects.toThrow("provider does not match");
  });
  it("rejects missing frozen bot data", async () => {
    const run = reserved();
    run.bots = {};
    await expect(openPipelineAgent(async () => run, request())).rejects.toThrow();
  });
  it("propagates unavailable persisted snapshots", async () => {
    await expect(openPipelineAgent(async () => { throw new Error("Cannot read snapshot"); }, request())).rejects.toThrow("Cannot read snapshot");
  });
  it("rejects app bindings even alongside a valid workflow marker", async () => {
    const open = { ...request(), metadata: { ...request().metadata, botwise: { botId } } };
    await expect(openPipelineAgent(async () => reserved(), open)).rejects.toThrow("app bot binding");
  });
  it("fails closed for malformed markers", async () => {
    const open = { ...request(), metadata: { [PIPELINE_METADATA_KEY]: null } };
    await expect(openPipelineAgent(async () => reserved(), open)).rejects.toThrow();
  });
});

describe("workflow native host boundary", () => {
  it("discards saved permission-relaxing options for non-worktree attempts", () => {
    const snapshot = { ...reserved().bots[botId], modeId: "full-access", thinkingOptionId: "saved", providerOptions: { permissionMode: "bypassPermissions", autoApprove: true } };
    expect(pipelineAgentConfig(snapshot, false)).toEqual({ provider: "claude/test", modeId: "plan" });
  });
  it("refuses providers without a supported read-only mode outside a worktree", () => {
    const snapshot = { ...reserved().bots[botId], provider: "codex" };
    expect(() => pipelineAgentConfig(snapshot, false)).toThrow("enable a worktree");
    expect(pipelineAgentConfig(snapshot, true)).toEqual({ provider: "codex/test" });
  });
  it("passes frozen config and stable reserved IDs without app metadata", async () => {
    const create = vi.fn().mockResolvedValue({ id: attemptId });
    const adapter = new PipelineNativeAdapter({ agents: { create } } as unknown as PluginHandlerContext["paseo"]);
    const run = reserved();
    await adapter.create(run, run.attempts[0], "Task and data");
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ agentId: attemptId, clientMessageId: attemptId, config: { provider: "claude/test", modeId: "plan" }, metadata: { [PIPELINE_METADATA_KEY]: { runId, attemptId } } }));
  });
  it("never archives a native agent with another run's ownership marker", async () => {
    const archive = vi.fn();
    const refresh = vi.fn().mockResolvedValue({ agent: { id: attemptId, metadata: { [PIPELINE_METADATA_KEY]: { runId: attemptId, attemptId } } } });
    const adapter = new PipelineNativeAdapter({ agents: { ref: () => ({ archive, refresh }) } } as unknown as PluginHandlerContext["paseo"]);
    const run = reserved();
    await expect(adapter.cancel(run, run.attempts[0])).rejects.toThrow("before archive");
    expect(archive).not.toHaveBeenCalled();
  });
  it("requires a refresh confirming archive and no active turn", async () => {
    const agent = { id: attemptId, metadata: { [PIPELINE_METADATA_KEY]: { runId, attemptId } }, archivedAt: null, activeTurn: { id: "still-running" } };
    const archive = vi.fn().mockResolvedValue({ archivedAt: "2026-12-07T00:00:00.000Z" });
    const refresh = vi.fn().mockResolvedValue({ agent });
    const adapter = new PipelineNativeAdapter({ agents: { ref: () => ({ archive, refresh }) } } as unknown as PluginHandlerContext["paseo"]);
    const run = reserved();
    await expect(adapter.cancel(run, run.attempts[0])).rejects.toThrow("did not confirm termination");
    expect(archive).toHaveBeenCalledTimes(1);
  });
});

describe("workflow runtime reservation", () => {
  it("reconciles an uncertain canceled attempt on a later tick without replay", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-cancel-tick-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "cancel-tick", fixture.bots);
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    await runtime.initialize();
    const admitted = await store.mutateRun(run.id, null, (current) => reserveAttempt(current, "review", attemptId));
    const native = { id: attemptId, metadata: { [PIPELINE_METADATA_KEY]: { runId: run.id, attemptId } }, activeTurn: null, archivedAt: null as string | null };
    const create = vi.fn();
    const refresh = vi.fn().mockResolvedValueOnce(null).mockImplementation(async () => ({ agent: native }));
    runtime.connect({ agents: { create, ref: () => ({ refresh, archive: async () => { native.archivedAt = "2026-12-07T00:00:00.000Z"; } }) } } as unknown as PluginHandlerContext["paseo"]);
    try {
      expect((await runtime.cancel(run.id, admitted.revision)).attempts[0].state).toBe("unknown");
      await runtime.tick();
      expect((await store.getRun(run.id)).attempts[0]).toMatchObject({ state: "canceled", terminationUnconfirmed: false });
      expect(create).not.toHaveBeenCalled();
    } finally { await runtime.stop(); }
  });
  it("waits for connector cleanup even when workflow cleanup rejects", async () => {
    let release!: () => void;
    const connectorStop = new Promise<void>((resolve) => { release = resolve; });
    let settled = false;
    const stopping = stopPluginServices(Promise.resolve({ stop: async () => { throw new Error("Workflow persistence unavailable"); } }), Promise.resolve({ connectors: { stop: () => connectorStop } })).then(() => { settled = true; return null; }, (error: unknown) => { settled = true; return error; });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    release();
    const failure = await stopping;
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors[0].message).toBe("Workflow persistence unavailable");
  });
  it("bounds stalled native shutdown and persists uncertainty before late creation settles", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-stop-stalled-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "stalled", fixture.bots);
    let release!: (agent: { id: string }) => void;
    let entered!: () => void;
    const creating = new Promise<void>((resolve) => { entered = resolve; });
    const pending = new Promise<{ id: string }>((resolve) => { release = resolve; });
    const create = vi.fn(() => { entered(); return pending; });
    const log = vi.fn();
    const runtime = new PipelineRuntime(store, { log });
    await runtime.initialize();
    runtime.connect({ agents: { create } } as unknown as PluginHandlerContext["paseo"]);
    await runtime.tick();
    await creating;
    const admitted = await store.getRun(run.id);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let stopped = false;
    const stopping = runtime.stop().then(() => { stopped = true; });
    try {
      await vi.advanceTimersByTimeAsync(999);
      expect(stopped).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await store.mutateRun(run.id, null, (current) => current);
      await store.mutateRun(run.id, null, (current) => current);
      expect(stopped).toBe(true);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("shutdown settlement exceeded 1000 ms"));
      expect((await store.getRun(run.id)).attempts[0]).toMatchObject({ state: "unknown", terminationUnconfirmed: true });
    } finally {
      release({ id: admitted.attempts[0].agentId });
      await stopping;
      await runtime.settle();
      vi.useRealTimers();
    }
    expect((await store.getRun(run.id)).attempts[0]).toMatchObject({ state: "unknown", terminationUnconfirmed: true });
    expect(create).toHaveBeenCalledTimes(1);
  });
  it("waits for tracked native dispatch before finishing shutdown recovery", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-stop-dispatch-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "stop", fixture.bots);
    let release!: () => void;
    let entered!: () => void;
    const creating = new Promise<void>((resolve) => { entered = resolve; });
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    await runtime.initialize();
    const create = vi.fn(async (input: { agentId: string }) => { entered(); await pending; return { id: input.agentId }; });
    runtime.connect({ agents: { create, ref: () => ({ refresh: async () => null }) } } as unknown as PluginHandlerContext["paseo"]);
    await runtime.tick();
    await creating;
    let stopped = false;
    const stopping = runtime.stop().then(() => { stopped = true; });
    await store.mutateRun(run.id, null, (current) => current);
    await store.mutateRun(run.id, null, (current) => current);
    try { expect(stopped).toBe(false); }
    finally { release(); await stopping; await runtime.settle(); }
    const saved = await store.getRun(run.id);
    expect(saved.attempts[0].state).toBe("unknown");
    expect(saved.attempts[0].terminationUnconfirmed).toBe(true);
  });
  it.each([false, true])("reconciles uncertain native cancellation after acknowledgement=%s without replay", async (acknowledged) => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-cancel-reconcile-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "cancel", fixture.bots);
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    await runtime.initialize();
    const uncertain = await store.mutateRun(run.id, null, (current) => {
      const unknown = markAttemptUnknown(reserveAttempt(current, "review", attemptId), attemptId, "Connection lost");
      return acknowledged ? acknowledgeUnknown(unknown, "review", "Inspected") : unknown;
    });
    const native = { id: attemptId, metadata: { [PIPELINE_METADATA_KEY]: { runId: run.id, attemptId } }, activeTurn: null, archivedAt: null as string | null };
    const create = vi.fn();
    runtime.connect({ agents: { create, ref: () => ({ refresh: async () => ({ agent: native }), archive: async () => { native.archivedAt = "2026-12-07T00:00:00.000Z"; } }) } } as unknown as PluginHandlerContext["paseo"]);
    try {
      const canceled = await runtime.cancel(run.id, uncertain.revision);
      expect(canceled.attempts[0].terminationUnconfirmed).toBe(false);
      expect(canceled.attempts[0].state).toBe("canceled");
      await runtime.tick();
      expect(create).not.toHaveBeenCalled();
    } finally { await runtime.stop(); }
  });
  it("blocks scheduled preflight at full failure capacity but admits manual work across ticks", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-full-failure-ledger-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const manual = await store.start(runId, {}, "manual", fixture.bots);
    const scheduledId = "50000000-0000-4000-8000-000000000001";
    await store.saveDefinition(pipelineDefinitionSchema.parse({ ...fixture.definition, id: scheduledId, revision: 0, active: true, schedule: { kind: "daily", time: "12:00", day: 1, cron: "", timezone: "UTC" } }), null);
    const failures = Array.from({ length: 1000 }, (_, index) => ({ definitionId: scheduledId, requestKey: `old:${index}`, note: "Previous start failed", at: "2026-12-06T00:00:00.000Z" }));
    await writeFile(join(root, "pipelines", "start-failures.json"), JSON.stringify(failures));
    const startScheduled = vi.fn().mockRejectedValue(new Error("Paused bot preflight must not run"));
    const create = vi.fn(async (input: { agentId: string }) => ({ id: input.agentId }));
    const runtime = new PipelineRuntime(store, { log: () => undefined, now: () => new Date("2026-12-07T12:00:20.000Z"), startScheduled });
    await runtime.initialize();
    runtime.connect({ agents: { create } } as unknown as PluginHandlerContext["paseo"]);
    await runtime.tick();
    await runtime.settle();
    await runtime.tick();
    expect(startScheduled).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
    expect((await store.getRun(manual.run.id)).attempts).toHaveLength(1);
    expect(await store.schedulingBlocked()).toContain("Scheduled starts blocked");
    expect(await store.listStartFailures()).toHaveLength(1000);
    await runtime.stop();
  });
  it("persists a failed scheduled occurrence across restart without stalling unrelated work", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-schedule-failure-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const valid = await store.start(runId, {}, "manual", fixture.bots);
    const badId = "40000000-0000-4000-8000-000000000001";
    await store.saveDefinition(pipelineDefinitionSchema.parse({ ...fixture.definition, id: badId, revision: 0, active: true, schedule: { kind: "daily", time: "12:00", day: 1, cron: "", timezone: "UTC" } }), null);
    const startScheduled = vi.fn().mockRejectedValue(new Error("Selected bot is paused"));
    const create = vi.fn(async (input: { agentId: string }) => ({ id: input.agentId }));
    const runtime = new PipelineRuntime(store, { log: () => undefined, now: () => new Date("2026-12-07T12:00:20.000Z"), startScheduled });
    await runtime.initialize();
    runtime.connect({ agents: { create } } as unknown as PluginHandlerContext["paseo"]);
    await runtime.tick();
    await runtime.settle();
    expect((await store.getRun(valid.run.id)).attempts).toHaveLength(1);
    expect(create).toHaveBeenCalledTimes(1);
    await runtime.stop();
    const reopened = new PipelineStore(new BotStore(root));
    const failures = await reopened.listStartFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ definitionId: badId, requestKey: "schedule:2026-12-07T12:00:00.000Z", note: "Scheduled start failed before admission: Selected bot is paused" });
    const restarted = new PipelineRuntime(reopened, { log: () => undefined, now: () => new Date("2026-12-07T12:00:25.000Z"), startScheduled });
    restarted.connect({ agents: { create } } as unknown as PluginHandlerContext["paseo"]);
    await restarted.tick();
    expect(startScheduled).toHaveBeenCalledTimes(1);
    expect(await reopened.listStartFailures()).toHaveLength(1);
    await expect(reopened.start(badId, {}, "schedule:2026-12-07T12:00:00.000Z", fixture.bots)).rejects.toThrow("previously failed to start");
    await restarted.stop();
  });
  it("persists unknown before refusing a reserved attempt's interactive reopen", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-reopen-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "reopen", fixture.bots);
    await store.mutateRun(run.id, null, (current) => reserveAttempt(current, "review", attemptId));
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    await expect(runtime.open({ ...request(), metadata: { [PIPELINE_METADATA_KEY]: { runId: run.id, attemptId } }, reason: "resume" })).rejects.toThrow("reopen refused");
    expect((await store.getRun(run.id)).attempts[0].state).toBe("unknown");
    expect((await store.getRun(run.id)).attempts[0].note).toContain("cannot be revalidated atomically");
    await runtime.stop();
  });
  it("admits valid older work when a newer run contains an unauthorized script", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-run-isolation-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const valid = await store.start(runId, {}, "older", fixture.bots);
    const scriptId = "30000000-0000-4000-8000-000000000001";
    await store.saveDefinition(pipelineDefinitionSchema.parse({ ...fixture.definition, id: scriptId, revision: 0, steps: [{ id: "script", title: "Not authorized", kind: "script", executable: process.execPath, scriptAllowed: true }] }), null);
    const unauthorized = await store.start(scriptId, {}, "newer", []);
    const rejected = unauthorized.run;
    rejected.definition.steps[0].scriptAllowed = false;
    rejected.instances[0].state = "skipped";
    rejected.instances[0].note = "Admission failed: script is not explicitly allowed";
    rejected.state = "failed";
    await writeFile(join(root, "pipelines", "runs", `${rejected.id}.json`), JSON.stringify(rejected));
    const create = vi.fn(async (input: { agentId: string }) => ({ id: input.agentId }));
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    await runtime.initialize();
    runtime.connect({ agents: { create } } as unknown as PluginHandlerContext["paseo"]);
    await runtime.tick();
    await runtime.settle();
    expect((await store.getRun(valid.run.id)).attempts).toHaveLength(1);
    expect((await store.getRun(unauthorized.run.id)).attempts).toHaveLength(0);
    expect((await store.getRun(unauthorized.run.id)).instances[0].note).toContain("script is not explicitly allowed");
    expect(create).toHaveBeenCalledTimes(1);
    await runtime.stop();
  });
  it("denies write and approval requests for an exact owned non-worktree attempt", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-readonly-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "permission", fixture.bots);
    await store.mutateRun(run.id, null, (current) => reserveAttempt(current, "review", attemptId));
    const respondToPermission = vi.fn().mockResolvedValue(undefined);
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    runtime.connect({ agents: { ref: () => ({ respondToPermission }) } } as unknown as PluginHandlerContext["paseo"]);
    await runtime.permission({ id: attemptId, metadata: { [PIPELINE_METADATA_KEY]: { runId: run.id, attemptId } } } as unknown as import("@getpaseo/plugin/server").PluginHookAgent, { id: "write-request", name: "write_file" });
    expect(respondToPermission).toHaveBeenCalledWith({ requestId: "write-request", response: { behavior: "deny", interrupt: true, message: "Non-worktree workflow attempts are read-only. Enable a worktree for write-capable work." } });
    await runtime.stop();
  });
  it("allows inspect_workspace for a non-worktree attempt, by structured identity or provider name", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-readonly-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "permission", fixture.bots);
    await store.mutateRun(run.id, null, (current) => reserveAttempt(current, "review", attemptId));
    const respondToPermission = vi.fn().mockResolvedValue(undefined);
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    runtime.connect({ agents: { ref: () => ({ respondToPermission }) } } as unknown as PluginHandlerContext["paseo"]);
    const agent = { id: attemptId, metadata: { [PIPELINE_METADATA_KEY]: { runId: run.id, attemptId } } } as unknown as import("@getpaseo/plugin/server").PluginHookAgent;
    await runtime.permission(agent, { id: "inspect-structured", name: "inspect_workspace", mcp: { server: "paseo", tool: "inspect_workspace" } });
    await runtime.permission(agent, { id: "inspect-named", name: "mcp__paseo__inspect_workspace" });
    expect(respondToPermission).toHaveBeenCalledWith({ requestId: "inspect-structured", response: { behavior: "allow" } });
    expect(respondToPermission).toHaveBeenCalledWith({ requestId: "inspect-named", response: { behavior: "allow" } });
    await runtime.stop();
  });
  it("persists native identity before create and preserves an early completion", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-runtime-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "start", fixture.bots);
    let runtime: PipelineRuntime;
    const create = vi.fn(async (options: { agentId: string; metadata: PluginSessionOpenRequest["metadata"] }) => {
      const saved = await store.getRun(run.id);
      expect(saved.attempts[0].agentId).toBe(options.agentId);
      expect(saved.attempts[0].state).toBe("reserved");
      const agent = { id: options.agentId, metadata: options.metadata } as unknown as import("@getpaseo/plugin/server").PluginHookAgent;
      await runtime.beginTurn(agent, "turn-one");
      await runtime.completeTurn(agent, "turn-one", { kind: "completed" });
      return { id: options.agentId };
    });
    const paseo = { agents: { create, ref: (id: string) => ({ timeline: { refetch: async () => ({ entries: [{ turnId: "turn-one", item: { type: "user_message", clientMessageId: id, text: "Task" } }, { turnId: "turn-one", item: { type: "assistant_message", text: "Exact report" } }] }) } }) } } as unknown as PluginHandlerContext["paseo"];
    runtime = new PipelineRuntime(store, { log: () => undefined });
    await runtime.initialize();
    runtime.connect(paseo);
    await runtime.tick();
    await runtime.settle();
    const saved = await store.getRun(run.id);
    expect(saved.state).toBe("succeeded");
    expect(saved.attempts[0].result).toBe("Exact report");
    expect(create).toHaveBeenCalledTimes(1);
    await runtime.stop();
  });
  it("does not settle an unrelated turn when the initial begin hook was missed", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-correlation-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "start", fixture.bots);
    await store.mutateRun(run.id, null, (current) => reserveAttempt(current, "review", attemptId));
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    const paseo = { agents: { ref: () => ({ timeline: { refetch: async () => ({ entries: [{ turnId: "later-turn", item: { type: "user_message", clientMessageId: runId, text: "Unrelated follow-up" } }, { turnId: "later-turn", item: { type: "assistant_message", text: "Wrong report" } }] }) } }) } } as unknown as PluginHandlerContext["paseo"];
    runtime.connect(paseo);
    await runtime.completeTurn({ id: attemptId, metadata: { [PIPELINE_METADATA_KEY]: { runId: run.id, attemptId } } } as unknown as import("@getpaseo/plugin/server").PluginHookAgent, "later-turn", { kind: "completed" });
    const saved = await store.getRun(run.id);
    expect(saved.attempts[0].state).toBe("unknown");
    expect(saved.attempts[0].result).toBeNull();
    expect(saved.attempts[0].note).toContain("Initial turn correlation unavailable");
    await runtime.stop();
  });
  it("ignores null completion and never replays interrupted native execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-recovery-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "start", fixture.bots);
    await store.mutateRun(run.id, null, (current) => reserveAttempt(current, "review", attemptId));
    const create = vi.fn();
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    runtime.connect({ agents: { create } } as unknown as PluginHandlerContext["paseo"]);
    await runtime.completeTurn({ id: attemptId, metadata: { [PIPELINE_METADATA_KEY]: { runId: run.id, attemptId } } } as unknown as import("@getpaseo/plugin/server").PluginHookAgent, null, { kind: "completed" });
    expect((await store.getRun(run.id)).attempts[0].state).toBe("reserved");
    await runtime.tick();
    await runtime.tick();
    expect((await store.getRun(run.id)).attempts[0].state).toBe("unknown");
    expect(create).not.toHaveBeenCalled();
    await runtime.stop();
  });
  it("keeps an uncertain native dispatch unknown without automatic fallback", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-dispatch-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "start", fixture.bots);
    const create = vi.fn().mockRejectedValue(new Error("Connection lost after send"));
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    await runtime.initialize();
    runtime.connect({ agents: { create } } as unknown as PluginHandlerContext["paseo"]);
    await runtime.tick();
    await runtime.settle();
    await runtime.tick();
    const saved = await store.getRun(run.id);
    expect(saved.state).toBe("unknown");
    expect(saved.attempts).toHaveLength(1);
    expect(saved.attempts[0].note).toContain("Connection lost after send");
    expect(create).toHaveBeenCalledTimes(1);
    await runtime.stop();
  });
  it("passes the bounded data envelope to a real scratch script and persists its output", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-script-runtime-"));
    const store = new PipelineStore(new BotStore(root));
    const definition = pipelineDefinitionSchema.parse({ ...reserved().definition, revision: 0, cwd: root, inputs: { topic: "literal value" }, steps: [{ id: "check", title: "Check", kind: "script", executable: process.execPath, args: ["-e", "let input='';process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>process.stdout.write(JSON.parse(input).inputs.topic))"], scriptAllowed: true }] });
    await store.saveDefinition(definition, null);
    const { run } = await store.start(runId, {}, "script", []);
    const create = vi.fn();
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    await runtime.initialize();
    runtime.connect({ agents: { create } } as unknown as PluginHandlerContext["paseo"]);
    await runtime.tick();
    await runtime.settle();
    const saved = await store.getRun(run.id);
    expect(saved.state).toBe("succeeded");
    expect(saved.attempts[0].result).toBe("literal value");
    expect(create).not.toHaveBeenCalled();
    await runtime.stop();
  });
  it("reserves a scheduled occurrence once and uses saved inputs", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-schedule-"));
    const store = new PipelineStore(new BotStore(root));
    const definition = pipelineDefinitionSchema.parse({ ...reserved().definition, revision: 0, cwd: root, inputs: { topic: "saved default" }, requiredInputs: ["topic"], active: true, schedule: { kind: "daily", time: "12:00", day: 1, cron: "", timezone: "UTC" }, steps: [{ id: "approval", title: "Approve", kind: "gate", question: "Accept?", choices: ["yes", "no"], successChoice: "yes" }] });
    await store.saveDefinition(definition, null);
    const start = vi.fn(async (_paseo: unknown, frozen: typeof definition, key: string) => { await store.start(frozen.id, {}, key, []); });
    const runtime = new PipelineRuntime(store, { log: () => undefined, now: () => new Date("2026-12-07T12:00:20.000Z"), startScheduled: start });
    runtime.connect({} as PluginHandlerContext["paseo"]);
    await runtime.tick();
    await runtime.tick();
    expect(start).toHaveBeenCalledTimes(1);
    const runs = await store.listRuns();
    expect(runs).toHaveLength(1);
    expect(runs[0].inputs).toEqual({ topic: "saved default" });
    expect(runs[0].requestKey).toBe("schedule:2026-12-07T12:00:00.000Z");
    await runtime.stop();
  });
  it("counts persisted native activity across runs after create promises finish", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-host-budget-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    const definition = pipelineDefinitionSchema.parse({ ...fixture.definition, revision: 0, cwd: root, inputs: { topics: ["a", "b", "c", "d", "e", "f", "g", "h"] }, steps: [{ ...fixture.definition.steps[0], mapInput: "topics" }], budget: { maxConcurrent: 8, maxAttempts: 20, reservedTokens: 20000, reservedCostCents: 2000 } });
    await store.saveDefinition(definition, null);
    await store.start(runId, {}, "first", fixture.bots);
    await store.start(runId, {}, "second", fixture.bots);
    const create = vi.fn(async (input: { agentId: string }) => ({ id: input.agentId }));
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    await runtime.initialize();
    runtime.connect({ agents: { create } } as unknown as PluginHandlerContext["paseo"]);
    await runtime.tick();
    await runtime.settle();
    await runtime.tick();
    await runtime.settle();
    expect(create).toHaveBeenCalledTimes(8);
    expect((await store.listRuns()).flatMap((row) => row.attempts)).toHaveLength(8);
    await runtime.stop();
  });
  it("settles cancellation only after exact native archive refresh confirms no active turn", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-cancel-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "cancel", fixture.bots);
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    await runtime.initialize();
    const admitted = await store.mutateRun(run.id, null, (current) => reserveAttempt(current, "review", attemptId));
    const native = { id: attemptId, metadata: { [PIPELINE_METADATA_KEY]: { runId: run.id, attemptId } }, activeTurn: null, archivedAt: null as string | null };
    const archive = vi.fn(async () => { native.archivedAt = "2026-12-07T00:00:00.000Z"; return { archivedAt: native.archivedAt }; });
    runtime.connect({ agents: { ref: () => ({ refresh: async () => ({ agent: native }), archive }) } } as unknown as PluginHandlerContext["paseo"]);
    const canceled = await runtime.cancel(run.id, admitted.revision);
    expect(canceled.state).toBe("canceled");
    expect(canceled.attempts[0].state).toBe("canceled");
    expect(canceled.attempts[0].turnId).toBeNull();
    expect(canceled.attempts[0].terminationUnconfirmed).toBe(false);
    expect(archive).toHaveBeenCalledTimes(1);
    await runtime.stop();
  });
  it("keeps cancellation unknown if native archive confirmation fails", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-cancel-unknown-"));
    const store = new PipelineStore(new BotStore(root));
    const fixture = reserved();
    await store.saveDefinition({ ...fixture.definition, revision: 0 }, null);
    const { run } = await store.start(runId, {}, "cancel", fixture.bots);
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    await runtime.initialize();
    const admitted = await store.mutateRun(run.id, null, (current) => reserveAttempt(current, "review", attemptId));
    const native = { id: attemptId, metadata: { [PIPELINE_METADATA_KEY]: { runId: run.id, attemptId } }, activeTurn: { id: "still-running" }, archivedAt: null };
    runtime.connect({ agents: { ref: () => ({ refresh: async () => ({ agent: native }), archive: async () => ({ archivedAt: "2026-12-07T00:00:00.000Z" }) }) } } as unknown as PluginHandlerContext["paseo"]);
    const canceled = await runtime.cancel(run.id, admitted.revision);
    expect(canceled.state).toBe("unknown");
    expect(canceled.attempts[0].state).toBe("unknown");
    expect(canceled.attempts[0].terminationUnconfirmed).toBe(true);
    await runtime.stop();
  });
});
