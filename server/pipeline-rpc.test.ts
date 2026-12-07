import { describe, expect, it, vi } from "vitest";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { pipelineDefinitionSchema } from "../shared/pipelines";
import { applyPipelineAction, canonicalPipelineDefinition, freezePipelineBots, startPipeline } from "./pipeline-rpc";
import { createRun } from "./pipeline-engine";
import { BotStore } from "./store";
import { SkillStore } from "./skills";
import { PipelineStore } from "./pipeline-store";
import { PipelineRuntime } from "./pipeline-runtime";

const id = "10000000-0000-4000-8000-000000000001";
const definition = () => pipelineDefinitionSchema.parse({ version: 1, id, revision: 0, name: "Decision", cwd: "/scratch", steps: [{ id: "approval", title: "Approve", kind: "gate", question: "Accept report?", choices: ["yes", "no"], successChoice: "yes" }], budget: { maxConcurrent: 1, maxAttempts: 2, reservedTokens: 2000, reservedCostCents: 200 } });

describe("workflow owner actions", () => {
  it("rejects an owner-reviewed stale revision before snapshot preparation or dispatch", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-stale-start-"));
    const store = new PipelineStore(new BotStore(root));
    const reviewed = await store.saveDefinition({ ...definition(), cwd: root }, null);
    await store.saveDefinition({ ...reviewed, name: "Changed after review" }, reviewed.revision);
    const waitForReady = vi.fn().mockRejectedValue(new Error("Snapshot preparation must not run"));
    const create = vi.fn();
    const runtime = new PipelineRuntime(store, { log: () => undefined });
    const paseo = { providers: { waitForReady }, agents: { create } } as unknown as PluginHandlerContext["paseo"];
    await expect(startPipeline(runtime, paseo, id, {}, "reviewed-start", reviewed.revision)).rejects.toThrow("changed since review");
    expect(waitForReady).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(await store.listRuns()).toEqual([]);
    await runtime.stop();
  });
  it("rejects stale owner decisions without changing a pending gate", () => {
    const run = createRun(definition(), [], {}, "owner", id);
    expect(() => applyPipelineAction(run, { runId: id, expectedRevision: 0, action: "gate", instanceId: "approval", choice: "yes" })).toThrow("revision changed");
    expect(run.instances[0].state).toBe("needs_input");
  });
  it("accepts one configured owner gate choice", () => {
    const run = createRun(definition(), [], {}, "owner", id);
    const decided = applyPipelineAction(run, { runId: id, expectedRevision: 1, action: "gate", instanceId: "approval", choice: "yes" });
    expect(decided.state).toBe("succeeded");
    expect(decided.instances[0].decisions).toHaveLength(1);
    expect(() => applyPipelineAction(decided, { runId: id, expectedRevision: 1, action: "gate", instanceId: "approval", choice: "yes" })).toThrow("not awaiting");
  });
  it("rejects unconfigured gate choices", () => {
    const run = createRun(definition(), [], {}, "owner", id);
    expect(() => applyPipelineAction(run, { runId: id, expectedRevision: 1, action: "gate", instanceId: "approval", choice: "anything" })).toThrow("not configured");
  });
  it("requires a reason before acknowledging unknown execution", () => {
    const run = createRun(definition(), [], {}, "owner", id);
    expect(() => applyPipelineAction(run, { runId: id, expectedRevision: 1, action: "acknowledge", instanceId: "approval" })).toThrow("requires a note");
  });
  it("requires the whole definition step for rework", () => {
    const run = createRun(definition(), [], {}, "owner", id);
    expect(() => applyPipelineAction(run, { runId: id, expectedRevision: 1, action: "rework", instanceId: "approval" })).toThrow("whole stepId");
  });
});

describe("workflow snapshot hydration", () => {
  it("freezes only runtime, instruction, enabled memory and enabled Skill text", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-snapshot-"));
    const bots = new BotStore(root);
    const bot = await bots.save({ name: "Review", purpose: "Review reports", provider: "claude", model: "test", modeId: null, enabled: true, cwd: root, soul: "Original soul" });
    await bots.saveFile(bot.id, "memory", "Original memory", (await bots.readFile(bot.id, "memory")).revision);
    const skills = new SkillStore(bots);
    await skills.change(bot.id, { action: "save", id: "review", text: "Original skill", revision: "" });
    const workflow = pipelineDefinitionSchema.parse({ ...definition(), cwd: root, steps: [{ id: "review", title: "Review", kind: "agent", task: "Review", botIds: [bot.id] }] });
    const paseo = { providers: { waitForReady: async () => ({ entries: [{ provider: "claude", status: "ready", modes: [{ id: "plan" }], models: [{ id: "test" }] }] }) } } as unknown as PluginHandlerContext["paseo"];
    const snapshots = await freezePipelineBots(bots, paseo, workflow);
    await bots.saveFile(bot.id, "soul", "Edited soul", (await bots.readFile(bot.id, "soul")).revision);
    expect(snapshots[0].instructions).toContain("Original soul");
    expect(snapshots[0].instructions).toContain("Original memory");
    expect(snapshots[0].instructions).toContain("Original skill");
    expect(snapshots[0].instructions).not.toContain("Edited soul");
    expect(Object.keys(snapshots[0]).sort()).toEqual(["botId", "instructions", "modeId", "model", "name", "provider", "providerOptions", "thinkingOptionId"]);
  });
  it("canonicalizes the workflow folder", async () => {
    const root = await mkdtemp(join(tmpdir(), "pipeline-cwd-"));
    expect((await canonicalPipelineDefinition({ ...definition(), cwd: root })).cwd).toBe(await realpath(root));
  });
});
