import { expect, it } from "vitest";
import { captureRunConfirmation, confirmationIsStale, confirmedRunAction, compileStartRequest, compileInputRows, compileStartInputs, inputRows, newPipelineDefinition, newPipelineStep, parseLines, removePipelineStep, reorderSteps, switchStepKind, validateEditorDefinition } from "./pipeline-editor-model";

const definition = () => ({ ...newPipelineDefinition(), name: "Inspect project", cwd: "/project", inputs: { topic: "checkout", files: ["one.ts", "two.ts"] }, requiredInputs: ["topic"], steps: [{ ...newPipelineStep("inspect"), task: "Inspect input", botIds: ["reviewer-abcdef"] }] });

it("refuses to rebind a retry confirmation when polling advances the revision", () => {
  const run = { id: "run", revision: 4, instances: [{ id: "inspect", generation: 1, attemptId: "attempt-one" }] };
  const confirmation = captureRunConfirmation(run, { action: "retry", instanceId: "inspect" });
  expect(confirmationIsStale(confirmation, { ...run, revision: 5 })).toBe(true);
  expect(() => confirmedRunAction(confirmation, { ...run, revision: 5 })).toThrow("Run changed");
  expect(confirmation.action.expectedRevision).toBe(4);
});

it("captures acknowledgement note and attempt generation independently of later edits", () => {
  const run = { id: "run", revision: 4, instances: [{ id: "inspect", generation: 1, attemptId: "attempt-one" }] };
  const action = { action: "acknowledge" as const, instanceId: "inspect", note: "Inspected attempt one" };
  const confirmation = captureRunConfirmation(run, action);
  action.note = "Changed note";
  run.instances[0].attemptId = "attempt-two";
  expect(confirmation.instances).toEqual([{ id: "inspect", generation: 1, attemptId: "attempt-one" }]);
  expect(confirmation.action.note).toBe("Inspected attempt one");
  expect(confirmationIsStale(confirmation, run)).toBe(true);
  expect(confirmationIsStale(confirmation, { ...run, instances: [{ id: "inspect", generation: 2, attemptId: "attempt-one" }] })).toBe(true);
});

it("returns the reviewed cancel revision and whole-step target without rebinding", () => {
  const run = { id: "run", revision: 4, instances: [] };
  expect(confirmedRunAction(captureRunConfirmation(run, { action: "cancel" }), run)).toEqual({ action: "cancel", expectedRevision: 4 });
  expect(confirmedRunAction(captureRunConfirmation(run, { action: "rework", stepId: "inspect" }), run)).toEqual({ action: "rework", stepId: "inspect", expectedRevision: 4 });
  expect(confirmationIsStale(captureRunConfirmation(run, { action: "cancel" }), { ...run, id: "other" })).toBe(true);
});

it("starts the reviewed definition revision with the edited scalar and list inputs", () => {
  expect(compileStartRequest({ ...definition(), revision: 7 }, { topic: "review", files: ["changed.ts"] })).toEqual({ definitionId: "00000000-0000-0000-0000-000000000000", inputs: { topic: "review", files: ["changed.ts"] }, expectedDefinitionRevision: 7 });
});

it("starts inactive with positive bounded admission limits and rework cycles", () => {
  expect(newPipelineDefinition()).toMatchObject({ active: false, schedule: null, budget: { maxConcurrent: 1, maxAttempts: 20, reservedTokens: 100_000, reservedCostCents: 1_000 }, maxCycles: 1 });
});

it("keeps scalar defaults scalar and list defaults ordered", () => {
  expect(compileInputRows([{ name: "topic", kind: "text", value: "one\ntwo", required: true }, { name: "files", kind: "list", value: "a.ts\r\nb.ts", required: false }])).toEqual({ inputs: { topic: "one\ntwo", files: ["a.ts", "b.ts"] }, requiredInputs: ["topic"] });
});

it("prefills required inputs without a saved default", () => {
  expect(inputRows({ inputs: { files: ["b", "a"] }, requiredInputs: ["topic"] })).toEqual([{ name: "files", kind: "list", value: "b\na", required: false }, { name: "topic", kind: "text", value: "", required: true }]);
});

it("preserves empty arguments and whitespace while normalizing line endings", () => {
  expect(parseLines(" first \r\n\r\nlast\n")).toEqual([" first ", "", "last", ""]);
  expect(parseLines("")).toEqual([]);
});

it("rejects duplicate names rather than losing the earlier input", () => {
  expect(() => compileInputRows([{ name: "topic", kind: "text", value: "a", required: false }, { name: "topic", kind: "text", value: "b", required: false }])).toThrow("Duplicate input topic");
});

it("rejects an empty list and more than twenty mapped values", () => {
  expect(() => compileInputRows([{ name: "files", kind: "list", value: "", required: false }])).toThrow();
  expect(() => compileStartInputs(definition(), { files: Array(21).fill("file") })).toThrow();
});

it("resets agent-only fields when switching to a gate but preserves execution policy", () => {
  const step = { ...newPipelineStep("inspect"), task: "Inspect", botIds: ["reviewer", "backup"], worktree: true, needs: ["setup"], mapInput: "files", condition: "ended" as const, timeoutSeconds: 45, reserveTokens: 42, reserveCostCents: 3 };
  expect(switchStepKind(step, "gate")).toMatchObject({ task: "", botIds: [], worktree: false, choices: ["Continue", "Stop"], successChoice: "Continue", needs: ["setup"], mapInput: "files", condition: "ended", timeoutSeconds: 45, reserveTokens: 42, reserveCostCents: 3 });
});

it("clears script authorization and command when switching away from script", () => {
  expect(switchStepKind({ ...newPipelineStep("check", "script"), executable: "/bin/check", args: ["--check"], scriptAllowed: true }, "agent")).toMatchObject({ executable: null, args: [], scriptAllowed: false, question: "", choices: [], successChoice: null });
});

it("reorders without rewriting dependency IDs or mutating the source", () => {
  const steps = [newPipelineStep("first"), { ...newPipelineStep("second"), needs: ["first"] }];
  expect(reorderSteps(steps, 1, -1)).toMatchObject([{ id: "second", needs: ["first"] }, { id: "first" }]);
  expect(steps[0].id).toBe("first");
  expect(reorderSteps(steps, 0, -1)).toBe(steps);
});

it("removes prerequisites pointing to a removed step", () => {
  expect(removePipelineStep([newPipelineStep("first"), { ...newPipelineStep("second"), needs: ["first"] }], "first")).toMatchObject([{ id: "second", needs: [] }]);
});

it("preserves fan-out policy and maximum cycles when validating a draft", () => {
  const value = definition();
  value.steps[0].mapInput = "files";
  expect(validateEditorDefinition({ ...value, maxCycles: 7 }, ["reviewer-abcdef"])).toMatchObject({ maxCycles: 7, steps: [{ mapInput: "files", task: "Inspect input", botIds: ["reviewer-abcdef"] }] });
});

it("rejects dependency cycles and unavailable selected bots", () => {
  const value = definition();
  expect(() => validateEditorDefinition({ ...value, steps: [{ ...value.steps[0], needs: ["inspect"] }] })).toThrow("Prerequisite cycle");
  expect(() => validateEditorDefinition(value, [])).toThrow("Choose an available bot");
});

it("rejects missing dependencies and scalar fan-out inputs", () => {
  const value = definition();
  expect(() => validateEditorDefinition({ ...value, steps: [{ ...value.steps[0], needs: ["missing"] }] })).toThrow("Missing prerequisite missing");
  expect(() => validateEditorDefinition({ ...value, steps: [{ ...value.steps[0], mapInput: "topic" }] })).toThrow("must be a declared list");
});

it("overlays start inputs including arrays without changing saved defaults", () => {
  const value = definition();
  expect(compileStartInputs(value, { files: ["changed.ts"] })).toEqual({ topic: "checkout", files: ["changed.ts"] });
  expect(value.inputs.files).toEqual(["one.ts", "two.ts"]);
  expect(() => compileStartInputs(value, { topic: " " })).toThrow("Required input topic is missing");
});

it("rejects enabling a schedule with missing required defaults", () => {
  expect(() => validateEditorDefinition({ ...definition(), inputs: {}, active: true, schedule: { kind: "daily", time: "09:00", day: 1, cron: "" } })).toThrow("Required input topic is missing");
});

it("rejects an impossible schedule time before saving", () => {
  expect(() => validateEditorDefinition({ ...definition(), schedule: { kind: "daily", time: "99:99", day: 1, cron: "" } })).toThrow("24-hour time");
});
