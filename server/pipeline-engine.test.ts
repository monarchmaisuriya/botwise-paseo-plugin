import { expect, it } from "vitest";
import { pipelineDefinitionSchema } from "../shared/pipelines";
import { acknowledgeUnknown, beginAttempt, buildEnvelope, cancelRun, completeAttempt, confirmAttemptStopped, createRun, decideGate, effectiveInputs, pauseRun, readyInstances, recoverRun, reserveAttempt, resumeRun, retryInstance, reworkStep, validateDefinition, validateRun } from "./pipeline-engine";

const definitionId = "11111111-1111-4111-8111-111111111111";
function definition(steps: unknown[] = [{ id: "inspect", title: "Inspect", kind: "agent", task: "Report risks", botIds: ["scout-aaaaaa"] }]) {
  return pipelineDefinitionSchema.parse({ version: 1, id: definitionId, revision: 1, name: "Review", cwd: "/scratch", steps, budget: { maxConcurrent: 2, maxAttempts: 10, reservedTokens: 20_000, reservedCostCents: 2_000 } });
}

it("rejects cycles before a definition can be saved", () => {
  const value = definition([{ id: "first", title: "First", kind: "agent", task: "Check", botIds: ["scout-aaaaaa"], needs: ["second"] }, { id: "second", title: "Second", kind: "agent", task: "Check", botIds: ["scout-aaaaaa"], needs: ["first"] }]);
  expect(() => validateDefinition(value)).toThrow("cycle");
});

const now = "2026-12-07T20:00:00.000Z";
const runId = "22222222-2222-4222-8222-222222222222";
const firstId = "33333333-3333-4333-8333-333333333333";
const secondId = "44444444-4444-4444-8444-444444444444";
const thirdId = "55555555-5555-4555-8555-555555555555";
const snapshot = { botId: "scout-aaaaaa", name: "Scout", provider: "claude", model: "test", modeId: null, thinkingOptionId: null, providerOptions: {}, instructions: "Frozen instructions" };
const agent = (id: string, needs: string[] = []) => ({ id, title: id, kind: "agent", task: "Report risks", botIds: [snapshot.botId], needs });
const gate = (needs: string[] = []) => ({ id: "approve", title: "Approve", kind: "gate", question: "Continue?", choices: ["yes", "no"], successChoice: "yes", needs });
const start = (value = definition(), inputs = {}) => createRun(value, [snapshot], inputs, "request", runId, now);
const succeed = (run: ReturnType<typeof start>, instanceId: string, id: string) => completeAttempt(reserveAttempt(run, instanceId, id, now), id, "turn", "succeeded", "Report", now);

it("rejects missing prerequisites and duplicate step identities", () => {
  expect(() => validateDefinition(definition([agent("first", ["missing"])]))).toThrow("Missing prerequisite");
  expect(() => validateDefinition(definition([agent("first"), agent("first")]))).toThrow("Duplicate step");
});

it("rejects unsafe names, incompatible kinds, empty maps and missing required inputs", () => {
  expect(() => definition([agent("constructor")])).toThrow();
  expect(() => definition([{ ...gate(), executable: "/bin/echo" }])).toThrow("Only script");
  expect(() => start({ ...definition(), requiredInputs: ["topic"] })).toThrow("Required input topic");
  expect(() => start({ ...definition([{ ...agent("inspect"), mapInput: "topics" }]), inputs: {} })).toThrow("nonempty list");
  expect(() => start(definition(), { topics: [] })).toThrow();
});

it("overlays explicit inputs on defaults without accepting missing schedule defaults", () => {
  const value = { ...definition(), inputs: { topic: "default", keep: "saved" }, requiredInputs: ["topic"] };
  expect(effectiveInputs(value, { topic: "explicit" })).toEqual({ topic: "explicit", keep: "saved" });
  expect(() => validateDefinition({ ...value, inputs: {}, active: true, schedule: { kind: "daily", time: "09:00", day: 1, cron: "" } })).toThrow("Required input");
});

it("freezes instructions and definitions and rejects unavailable fallback snapshots", () => {
  const value = definition();
  const run = start(value);
  value.name = "Edited";
  expect(run.definition.name).toBe("Review");
  expect(run.bots[snapshot.botId].instructions).toBe("Frozen instructions");
  expect(() => createRun(definition(), [], {}, "request", runId, now)).toThrow("Unavailable bot");
});

it("maps in input order and joins every mapped instance", () => {
  const value = { ...definition([{ ...agent("inspect"), mapInput: "topics" }, agent("join", ["inspect"])]), inputs: { topics: ["second", "first"] } };
  const run = start(value);
  expect(run.instances.map((instance) => [instance.id, instance.item])).toEqual([["inspect:0", "second"], ["inspect:1", "first"], ["join", null]]);
  const one = succeed(run, "inspect:0", firstId);
  expect(readyInstances(one).map((instance) => instance.id)).toEqual(["inspect:1"]);
  const both = succeed(one, "inspect:1", secondId);
  expect(readyInstances(both).map((instance) => instance.id)).toEqual(["join"]);
  expect(buildEnvelope(both, "join").predecessors).toEqual([{ stepId: "inspect", instanceId: "inspect:0", state: "succeeded", result: "Report" }, { stepId: "inspect", instanceId: "inspect:1", state: "succeeded", result: "Report" }]);
});

it("runs ended cleanup after failure but skips success-only children", () => {
  const run = reserveAttempt(start(definition([agent("inspect"), agent("blocked", ["inspect"]), { ...agent("cleanup", ["inspect"]), condition: "ended" }])), "inspect", firstId, now);
  const failed = completeAttempt(run, firstId, "turn", "failed", "Failure", now);
  expect(failed.instances.find((instance) => instance.id === "blocked")).toMatchObject({ state: "skipped", note: "A success prerequisite did not succeed" });
  expect(readyInstances(failed).map((instance) => instance.id)).toEqual(["cleanup"]);
  expect(succeed(failed, "cleanup", secondId).state).toBe("failed");
});

it("accepts exact early completion and does not regress on late begin or duplicate completion", () => {
  const reserved = reserveAttempt(start(), "inspect", firstId, now);
  const completed = completeAttempt(reserved, firstId, "early", "succeeded", "Report", now);
  expect(completed.state).toBe("succeeded");
  expect(completed.attempts[0]).toMatchObject({ state: "succeeded", turnId: "early", result: "Report" });
  expect(beginAttempt(completed, firstId, "early", now)).toBe(completed);
  expect(completeAttempt(completed, firstId, "other", "failed", "Wrong", now)).toBe(completed);
  expect(reserved.attempts[0].state).toBe("reserved");
});

it("ignores null and mismatched agent turns and rejects empty success reports", () => {
  const run = beginAttempt(reserveAttempt(start(), "inspect", firstId, now), firstId, "exact", now);
  expect(completeAttempt(run, firstId, null, "succeeded", "Report", now)).toBe(run);
  expect(completeAttempt(run, firstId, "wrong", "succeeded", "Report", now)).toBe(run);
  expect(() => completeAttempt(run, firstId, "exact", "succeeded", "  ", now)).toThrow("nonempty report");
});

it("bounds result bytes and persists oversized dispatch as skipped before readiness", () => {
  const run = reserveAttempt(start(), "inspect", firstId, now);
  expect(() => completeAttempt(run, firstId, "turn", "succeeded", "é".repeat(40_000), now)).toThrow("64KB");
  const value = definition([agent("first"), agent("second"), agent("third"), agent("fourth"), agent("join", ["first", "second", "third", "fourth"]), { ...agent("cleanup", ["join"]), condition: "ended" }]);
  const first = completeAttempt(reserveAttempt(start(value), "first", firstId, now), firstId, "turn", "succeeded", "x".repeat(65_536), now);
  const second = completeAttempt(reserveAttempt(first, "second", secondId, now), secondId, "turn", "succeeded", "x".repeat(65_536), now);
  const third = completeAttempt(reserveAttempt(second, "third", thirdId, now), thirdId, "turn", "succeeded", "x".repeat(65_536), now);
  const oversized = completeAttempt(reserveAttempt(third, "fourth", "66666666-6666-4666-8666-666666666666", now), "66666666-6666-4666-8666-666666666666", "turn", "succeeded", "x".repeat(65_536), now);
  expect(oversized.instances[4]).toMatchObject({ state: "skipped", note: "Admission failed: dispatch envelope exceeds 256KB", attemptId: null });
  expect(readyInstances(oversized).map((instance) => instance.id)).toEqual(["cleanup"]);
  expect(oversized.attempts).toHaveLength(4);
  expect(succeed(oversized, "cleanup", "77777777-7777-4777-8777-777777777777").state).toBe("failed");
});

it("reserves concurrency and never refunds attempt or cost capacity", () => {
  const value = { ...definition([agent("first"), agent("second")]), budget: { maxConcurrent: 1, maxAttempts: 1, reservedTokens: 1_000, reservedCostCents: 100 } };
  const run = reserveAttempt(start(value), "first", firstId, now);
  expect(readyInstances(run)).toEqual([]);
  expect(() => reserveAttempt(run, "second", secondId, now)).toThrow("not ready");
  const ended = completeAttempt(run, firstId, "turn", "succeeded", "Report", now);
  expect(ended.instances[1]).toMatchObject({ state: "skipped", note: "Budget exhausted: maximum attempts" });
  expect(ended).toMatchObject({ state: "failed", reservedTokens: 1_000, reservedCostCents: 100 });
});

it("skips permanently unaffordable work and settles cleanup", () => {
  const value = { ...definition([agent("large"), { ...agent("cleanup", ["large"]), condition: "ended", reserveTokens: 1, reserveCostCents: 1 }]), budget: { maxConcurrent: 2, maxAttempts: 10, reservedTokens: 100, reservedCostCents: 100 } };
  const run = start(value);
  expect(run.instances[0]).toMatchObject({ state: "skipped", note: "Budget exhausted: reserved tokens" });
  expect(readyInstances(run).map((instance) => instance.id)).toEqual(["cleanup"]);
  expect(succeed(run, "cleanup", firstId).state).toBe("failed");
});

it("waits for the owner gate and treats rejection as a failed outcome", () => {
  const run = start(definition([gate(), { ...agent("cleanup", ["approve"]), condition: "ended" }]));
  expect(run.state).toBe("needs_input");
  expect(() => decideGate(run, "approve", "unknown", now)).toThrow("not configured");
  const rejected = decideGate(run, "approve", "no", now);
  expect(rejected.instances[0]).toMatchObject({ state: "failed", choice: "no" });
  expect(readyInstances(rejected).map((instance) => instance.id)).toEqual(["cleanup"]);
  expect(() => decideGate(rejected, "approve", "yes", now)).toThrow("not awaiting");
});

it("reworks the whole mapped step and descendants while retaining decisions and attempts", () => {
  const value = { ...definition([{ ...agent("inspect"), mapInput: "topics" }, gate(["inspect"])]), inputs: { topics: ["one", "two"] } };
  const completed = decideGate(succeed(succeed(start(value), "inspect:0", firstId), "inspect:1", secondId), "approve", "yes", now);
  const reworked = reworkStep(completed, "inspect", now);
  expect(reworked.cycle).toBe(1);
  expect(reworked.instances.map((instance) => [instance.id, instance.generation, instance.state, instance.choice])).toEqual([["inspect:0", 1, "waiting", null], ["inspect:1", 1, "waiting", null], ["approve", 1, "waiting", null]]);
  expect(reworked.instances[2].decisions).toEqual([{ generation: 0, choice: "yes", at: now }]);
  expect(reworked.attempts).toHaveLength(2);
  expect(() => decideGate(reworked, "approve", "yes", now)).toThrow("not awaiting");
  expect(completeAttempt(reworked, firstId, "turn", "succeeded", "Stale", now)).toBe(reworked);
});

it("rejects rework with an active descendant and once cycles are exhausted", () => {
  const active = reserveAttempt(succeed(start(definition([agent("first"), agent("second", ["first"])])), "first", firstId), "second", secondId, now);
  expect(() => reworkStep(active, "first", now)).toThrow("active or unknown");
  const once = reworkStep(succeed(start(), "inspect", firstId), "inspect", now);
  expect(() => reworkStep(succeed(once, "inspect", secondId), "inspect", now)).toThrow("Maximum rework");
});

it("advances fallback only on explicit retry of confirmed failure", () => {
  const value = definition([{ ...agent("inspect"), botIds: [snapshot.botId, "writer-bbbbbb"] }]);
  const run = createRun(value, [snapshot, { ...snapshot, botId: "writer-bbbbbb" }], {}, "request", runId, now);
  const reserved = reserveAttempt(run, "inspect", firstId, now);
  expect(() => retryInstance(reserved, "inspect", now)).toThrow("confirmed failed");
  const failed = completeAttempt(reserved, firstId, "turn", "failed", "Failed", now);
  expect(readyInstances(failed)).toEqual([]);
  const fallback = reserveAttempt(retryInstance(failed, "inspect", now), "inspect", secondId, now);
  expect(fallback.attempts[1].botId).toBe("writer-bbbbbb");
  expect(fallback.attempts[0].state).toBe("failed");
});

it("recovers interrupted attempts as unknown and never releases descendants on acknowledgement", () => {
  const run = reserveAttempt(start(definition([agent("inspect"), { ...agent("cleanup", ["inspect"]), condition: "ended" }])), "inspect", firstId, now);
  const recovered = recoverRun(run, now);
  expect(recovered.state).toBe("unknown");
  expect(readyInstances(recovered)).toEqual([]);
  expect(recoverRun(recovered, now)).toBe(recovered);
  expect(() => retryInstance(recovered, "inspect", now)).toThrow("confirmed failed");
  expect(completeAttempt(recovered, firstId, "turn", "succeeded", "Late", now)).toBe(recovered);
  expect(() => acknowledgeUnknown(recovered, "inspect", " ", now)).toThrow("requires a note");
  const acknowledged = acknowledgeUnknown(recovered, "inspect", "Inspected native identity", now);
  expect(acknowledged.attempts[0]).toMatchObject({ state: "failed", note: "Acknowledged without termination proof: Inspected native identity" });
  expect(readyInstances(acknowledged)).toEqual([]);
  expect(acknowledged.state).toBe("failed");
});

it("pauses admission without rewriting active evidence and cancels only known-idle work", () => {
  const active = reserveAttempt(start(), "inspect", firstId, now);
  const paused = pauseRun(active, now);
  expect(paused.state).toBe("paused");
  expect(paused.attempts[0].state).toBe("reserved");
  expect(readyInstances(paused)).toEqual([]);
  expect(resumeRun(paused, now).state).toBe("running");
  expect(cancelRun(active, now).state).toBe("unknown");
  expect(cancelRun(start(), now)).toMatchObject({ state: "canceled", cancelRequested: true });
});

it("requires explicit script authorization and accepts null-turn script completion", () => {
  const value = definition([{ id: "check", title: "Check", kind: "script", executable: "/bin/echo" }]);
  expect(validateDefinition(value).steps[0].scriptAllowed).toBe(false);
  expect(() => start(value)).toThrow("explicitly allowed");
  const authorized = { ...value, steps: [{ ...value.steps[0], scriptAllowed: true }] };
  const run = reserveAttempt(start(authorized), "check", firstId, now);
  expect(completeAttempt(run, firstId, null, "succeeded", "", now).state).toBe("succeeded");
});

it("requires a frozen commit for writable instances and retains it through rework", () => {
  const value = definition([{ ...agent("inspect"), worktree: true }]);
  expect(() => start(value)).toThrow("frozen Git commit");
  const run = createRun(value, [snapshot], {}, "request", runId, now, "a".repeat(40));
  expect(reworkStep(succeed(run, "inspect", firstId), "inspect", now).baseRef).toBe("a".repeat(40));
});

it("reopens dependency-skipped descendants when a confirmed failure is explicitly retried", () => {
  const run = reserveAttempt(start(definition([agent("inspect"), gate(["inspect"])])), "inspect", firstId, now);
  const failed = completeAttempt(run, firstId, "turn", "failed", "Failure", now);
  expect(failed.instances[1].state).toBe("skipped");
  const retried = retryInstance(failed, "inspect", now);
  expect(retried.instances[1].state).toBe("waiting");
  expect(succeed(retried, "inspect", secondId).instances[1].state).toBe("needs_input");
});

it("validates cost admission independently of token and attempt limits", () => {
  const value = { ...definition(), budget: { maxConcurrent: 1, maxAttempts: 10, reservedTokens: 10_000, reservedCostCents: 99 } };
  expect(start(value).instances[0]).toMatchObject({ state: "skipped", note: "Budget exhausted: reserved cost" });
});

it("rejects persisted reservation totals and instance identities that disagree with their evidence", () => {
  const reserved = reserveAttempt(start(), "inspect", firstId, now);
  expect(() => validateRun({ ...reserved, reservedTokens: 0 })).toThrow("reservation totals");
  expect(() => validateRun({ ...reserved, instances: [{ ...reserved.instances[0], id: "other" }] })).toThrow("instance layout");
});

it("never converts acknowledgement of unknown execution into retry or rework authority", () => {
  const unknown = recoverRun(reserveAttempt(start(), "inspect", firstId, now), now);
  const acknowledged = acknowledgeUnknown(unknown, "inspect", "Execution inspected but termination remains unconfirmed", now);
  expect(acknowledged.state).toBe("failed");
  expect(() => retryInstance(acknowledged, "inspect", now)).toThrow("termination remains unconfirmed");
  expect(() => reworkStep(acknowledged, "inspect", now)).toThrow("termination remains unconfirmed");
});

it("rejects dangling attempt references and mismatched bot snapshot keys", () => {
  const run = reserveAttempt(start(), "inspect", firstId, now);
  expect(() => validateRun({ ...run, attempts: [{ ...run.attempts[0], instanceId: "missing" }] })).toThrow("Missing instance");
  expect(() => validateRun({ ...run, instances: [{ ...run.instances[0], attemptId: secondId }] })).toThrow("current instance generation");
  expect(() => validateRun({ ...run, bots: { "writer-bbbbbb": snapshot } })).toThrow("map key");
  expect(() => validateRun({ ...run, instances: [run.instances[0], run.instances[0]] })).toThrow("instance layout");
  expect(() => validateRun({ ...run, attempts: [run.attempts[0], run.attempts[0]] })).toThrow("Duplicate attempt");
});

it("rejects invalid schedule clocks, expressions and timezones before saving", () => {
  const schedule = { kind: "daily", time: "99:99", day: 1, cron: "" };
  expect(() => validateDefinition({ ...definition(), schedule })).toThrow("Schedule time");
  expect(() => validateDefinition({ ...definition(), schedule: { ...schedule, kind: "cron", time: "00:00", cron: "invalid" } })).toThrow("five fields");
  expect(() => validateDefinition({ ...definition(), schedule: { ...schedule, time: "09:00", timezone: "Invalid/Zone" } })).toThrow("time zone");
});

it("records confirmed native termination without inventing a turn and ignores late completion", () => {
  const run = cancelRun(reserveAttempt(start(), "inspect", firstId, now), now);
  const stopped = confirmAttemptStopped(run, firstId, "Exact native archive confirmed", now);
  expect(stopped.state).toBe("canceled");
  expect(stopped.attempts[0]).toMatchObject({ state: "canceled", turnId: null, endedAt: now, terminationUnconfirmed: false, note: "Exact native archive confirmed" });
  expect(completeAttempt(stopped, firstId, "late", "succeeded", "Late report", now)).toBe(stopped);
});

it("does not overwrite successful evidence when native completion wins the stop race", () => {
  const succeeded = succeed(start(), "inspect", firstId);
  expect(confirmAttemptStopped(succeeded, firstId, "Archive confirmed", now)).toBe(succeeded);
});

it("rejects terminal instance success without matching attempt or gate decision evidence", () => {
  const run = start();
  expect(() => validateRun({ ...run, state: "succeeded", instances: [{ ...run.instances[0], state: "succeeded", result: "Fabricated" }] })).toThrow("recorded attempt");
  const gated = start(definition([gate()]));
  expect(() => validateRun({ ...gated, state: "succeeded", instances: [{ ...gated.instances[0], state: "succeeded" }] })).toThrow("recorded gate decision");
});

it("settles oversized root inputs as a visible failed run without offering admission", () => {
  const list = Array(20).fill("x".repeat(2_000));
  const run = start(definition(), { first: list, second: list, third: list, fourth: list, fifth: list, sixth: list, seventh: list });
  expect(run).toMatchObject({ state: "failed", reservedTokens: 0, reservedCostCents: 0 });
  expect(run.instances[0]).toMatchObject({ state: "skipped", note: "Admission failed: dispatch envelope exceeds 256KB" });
  expect(run.attempts).toEqual([]);
  expect(readyInstances(run)).toEqual([]);
  expect(validateRun(run).state).toBe("failed");
});
