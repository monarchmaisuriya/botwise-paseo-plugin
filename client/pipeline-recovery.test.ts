import { expect, it } from "vitest";
import type { PipelineAttempt, PipelineRun } from "../shared/pipelines";
import { newPipelineDefinition, newPipelineStep } from "./pipeline-editor-model";
import { pipelineRecoverySummary } from "./pipeline-recovery";

const attempt = (changes: Partial<PipelineAttempt> = {}): PipelineAttempt => ({ id: "attempt-one", instanceId: "review", generation: 0, botId: "reviewer-abcdef", agentId: "agent-one", messageId: "message-one", turnId: "turn-one", state: "failed", result: null, note: "Acknowledged without termination proof: inspected", terminationUnconfirmed: true, reservedTokens: 1000, reservedCostCents: 100, createdAt: "2026-12-09T00:00:00.000Z", startedAt: null, endedAt: "2026-12-09T00:01:00.000Z", ...changes });
const run = (changes: Partial<PipelineRun> = {}): PipelineRun => ({ version: 1, id: "run-one", definition: { ...newPipelineDefinition(), steps: [{ ...newPipelineStep("review"), task: "Review", botIds: ["reviewer-abcdef"] }] }, bots: {}, inputs: {}, instances: [{ id: "review", stepId: "review", mapIndex: null, item: null, generation: 0, state: "failed", attemptId: "attempt-one", fallbackIndex: 0, result: null, note: null, choice: null, decisions: [] }], attempts: [attempt()], revision: 4, state: "failed", cycle: 0, reservedTokens: 1000, reservedCostCents: 100, requestKey: "dummy-request", createdAt: "2026-12-09T00:00:00.000Z", updatedAt: "2026-12-09T00:01:00.000Z", baseRef: null, paused: false, cancelRequested: true, notes: [], ...changes });

it("retains acknowledged failed attempts with exact identities and unconfirmed termination despite an end timestamp", () => {
  expect(pipelineRecoverySummary(run())).toMatchObject({ needed: true, attempts: [{ id: "attempt-one", instanceId: "review", generation: 0, agentId: "agent-one", messageId: "message-one", turnId: "turn-one", state: "failed", endedAt: "2026-12-09T00:01:00.000Z", termination: "Unconfirmed. Recorded end time is not termination proof.", note: "Acknowledged without termination proof: inspected", canOpenAgent: true }] });
});

it("keeps an unknown run visible even when no uncertain identity is recorded", () => {
  expect(pipelineRecoverySummary(run({ state: "unknown", attempts: [] }))).toEqual({ needed: true, attempts: [] });
});

it("omits settled attempts and does not turn ordinary failure into a recovery warning", () => {
  expect(pipelineRecoverySummary(run({ attempts: [attempt({ terminationUnconfirmed: false })] }))).toEqual({ needed: false, attempts: [] });
});

it("preserves unknown legacy script evidence even without an unconfirmed flag and offers no native agent", () => {
  const scriptRun = run({ definition: { ...newPipelineDefinition(), steps: [{ ...newPipelineStep("review", "script"), executable: "/bin/true", scriptAllowed: true }] }, attempts: [attempt({ botId: null, state: "unknown", terminationUnconfirmed: false, turnId: null, endedAt: null, note: null })] });
  expect(pipelineRecoverySummary(scriptRun)).toMatchObject({ needed: true, attempts: [{ id: "attempt-one", agentId: "agent-one", turnId: null, endedAt: null, note: null, canOpenAgent: false }] });
});

it("retains historical uncertain identities without mutating or projecting reports and instructions", () => {
  const input = run({ instances: [{ ...run().instances[0], generation: 1, attemptId: "attempt-two" }], attempts: [attempt({ result: "private report" }), attempt({ id: "attempt-two", generation: 1, terminationUnconfirmed: false })] });
  const before = structuredClone(input);
  const summary = pipelineRecoverySummary(input);
  expect(summary.attempts).toHaveLength(1);
  expect(summary.attempts[0]).toMatchObject({ id: "attempt-one", generation: 0 });
  expect(summary.attempts[0]).not.toHaveProperty("result");
  expect(summary).not.toHaveProperty("bots");
  expect(summary).not.toHaveProperty("inputs");
  expect(input).toEqual(before);
});
