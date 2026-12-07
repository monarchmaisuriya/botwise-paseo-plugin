import { randomUUID } from "node:crypto";
import { parseCron, scheduleToCron } from "./cron";
import { MAX_PIPELINE_ENVELOPE_BYTES, pipelineBotSnapshotSchema, pipelineDefinitionSchema, pipelineEnvelopeSchema, pipelineInputsSchema, pipelineResultSchema, pipelineRunSchema, type PipelineAttempt, type PipelineBotSnapshot, type PipelineDefinition, type PipelineInputs, type PipelineInstance, type PipelineRun, type PipelineStep } from "../shared/pipelines";

export function validateDefinition(value: unknown): PipelineDefinition {
  const definition = pipelineDefinitionSchema.parse(value);
  if (definition.schedule) {
    parseCron(scheduleToCron(definition.schedule));
    if (definition.schedule.timezone) new Intl.DateTimeFormat("en-US", { timeZone: definition.schedule.timezone });
  }
  const steps = new Map(definition.steps.map((step) => [step.id, step]));
  if (steps.size !== definition.steps.length) throw new Error("Duplicate step IDs");
  if (new Set(definition.requiredInputs).size !== definition.requiredInputs.length) throw new Error("Duplicate required inputs");
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) throw new Error(`Dependency cycle at ${id}`);
    if (visited.has(id)) return;
    const step = steps.get(id);
    if (!step) throw new Error(`Missing prerequisite ${id}`);
    visiting.add(id);
    for (const need of step.needs) visit(need);
    visiting.delete(id);
    visited.add(id);
  };
  for (const step of definition.steps) visit(step.id);
  if (definition.active && definition.schedule) effectiveInputs(definition, {});
  return definition;
}

export function effectiveInputs(definition: PipelineDefinition, inputs: unknown): PipelineInputs {
  const values = pipelineInputsSchema.parse({ ...definition.inputs, ...pipelineInputsSchema.parse(inputs) });
  for (const name of definition.requiredInputs) {
    if (!Object.hasOwn(values, name) || (typeof values[name] === "string" && !values[name].trim())) throw new Error(`Required input ${name} is missing`);
  }
  for (const step of definition.steps) {
    if (step.mapInput && !Array.isArray(values[step.mapInput])) throw new Error(`Mapped input ${step.mapInput} must be a nonempty list`);
  }
  return values;
}

export function validateRun(value: unknown): PipelineRun {
  const run = pipelineRunSchema.parse(value);
  validateDefinition(run.definition);
  const values = effectiveInputs(run.definition, run.inputs);
  const expected = run.definition.steps.flatMap((step) => {
    const items = step.mapInput ? values[step.mapInput] as string[] : [null];
    return items.map((item, index) => ({ id: step.mapInput ? `${step.id}:${index}` : step.id, stepId: step.id, mapIndex: step.mapInput ? index : null, item }));
  });
  if (JSON.stringify(expected) !== JSON.stringify(run.instances.map(({ id, stepId, mapIndex, item }) => ({ id, stepId, mapIndex, item })))) throw new Error("Workflow instance layout disagrees with frozen definition and inputs");
  if (run.cycle > run.definition.maxCycles || run.instances.some((instance) => instance.generation > run.cycle)) throw new Error("Workflow generation exceeds its configured cycle");
  if (run.definition.steps.some((step) => step.worktree) && !run.baseRef) throw new Error("Writable workflow requires a frozen Git commit");
  for (const [id, snapshot] of Object.entries(run.bots)) if (id !== snapshot.botId) throw new Error("Bot snapshot identity disagrees with its map key");
  for (const step of run.definition.steps) for (const botId of step.botIds) if (!Object.hasOwn(run.bots, botId)) throw new Error(`Unavailable bot snapshot ${botId}`);
  if (new Set(run.attempts.map((attempt) => attempt.id)).size !== run.attempts.length || new Set(run.attempts.map((attempt) => attempt.agentId)).size !== run.attempts.length || new Set(run.attempts.map((attempt) => attempt.messageId)).size !== run.attempts.length) throw new Error("Duplicate attempt identity");
  if (run.attempts.reduce((total, attempt) => total + attempt.reservedTokens, 0) !== run.reservedTokens || run.attempts.reduce((total, attempt) => total + attempt.reservedCostCents, 0) !== run.reservedCostCents) throw new Error("Workflow reservation totals disagree with attempt evidence");
  if (run.reservedTokens > run.definition.budget.reservedTokens || run.reservedCostCents > run.definition.budget.reservedCostCents || run.attempts.length > run.definition.budget.maxAttempts || run.attempts.filter(active).length > run.definition.budget.maxConcurrent) throw new Error("Workflow budget exceeded");
  for (const attempt of run.attempts) {
    const instance = instanceOf(run, attempt.instanceId);
    const step = stepOf(run, instance);
    if (step.kind === "gate" || attempt.generation > instance.generation || (step.kind === "agent" ? !attempt.botId || !step.botIds.includes(attempt.botId) : attempt.botId !== null)) throw new Error("Attempt identity disagrees with its frozen step");
    if (attempt.reservedTokens !== step.reserveTokens || attempt.reservedCostCents !== step.reserveCostCents) throw new Error("Attempt reservation differs from its frozen step");
    if ((active(attempt) || attempt.state === "unknown") && (instance.attemptId !== attempt.id || attempt.generation !== instance.generation)) throw new Error("Active attempt is not the current instance generation");
    if (attempt.state === "succeeded" && step.kind === "agent" && (!attempt.result?.trim() || !attempt.turnId)) throw new Error("Successful agent attempt lacks an exact turn and report");
    if (attempt.state === "unknown" && !attempt.terminationUnconfirmed) throw new Error("Unknown attempt must retain unconfirmed termination evidence");
  }
  for (const instance of run.instances) {
    const step = stepOf(run, instance);
    if (step.kind === "agent" && instance.fallbackIndex >= step.botIds.length) throw new Error("Fallback cursor exceeds configured bot snapshots");
    const attempt = run.attempts.find((candidate) => candidate.id === instance.attemptId);
    if (instance.attemptId !== null && (!attempt || attempt.instanceId !== instance.id || attempt.generation !== instance.generation)) throw new Error("Current attempt does not match its instance");
    if (attempt && (instance.state === "running" ? !active(attempt) : instance.state !== attempt.state)) throw new Error("Current attempt outcome disagrees with instance state");
    if ((instance.state === "running" || instance.state === "unknown") && !attempt) throw new Error("Active instance has no recorded attempt");
    if (step.kind !== "gate" && ["succeeded", "failed"].includes(instance.state) && !attempt) throw new Error("Terminal execution requires a recorded attempt");
    if (attempt && instance.result !== attempt.result) throw new Error("Current instance result disagrees with its attempt report");
    if (instance.decisions.some((decision) => decision.generation > instance.generation || !step.choices.includes(decision.choice))) throw new Error("Gate decision disagrees with its current generation or choices");
    if (instance.choice !== null && (step.kind !== "gate" || !step.choices.includes(instance.choice))) throw new Error("Gate choice is not configured");
    const decision = instance.decisions.find((candidate) => candidate.generation === instance.generation);
    if (step.kind === "gate" && ["succeeded", "failed"].includes(instance.state) && (!decision || decision.choice !== instance.choice || instance.result !== instance.choice || instance.state !== (instance.choice === step.successChoice ? "succeeded" : "failed"))) throw new Error("Terminal gate requires a matching recorded gate decision");
  }
  const converged = convergeRun(structuredClone(run));
  if (converged.state !== run.state || JSON.stringify(converged.instances) !== JSON.stringify(run.instances)) throw new Error("Workflow derived state disagrees with its evidence");
  return run;
}

type Clock = Date | string;
const at = (now: Clock) => typeof now === "string" ? new Date(now).toISOString() : now.toISOString();
const active = (attempt: PipelineAttempt) => attempt.state === "reserved" || attempt.state === "running";
const terminal = (instance: PipelineInstance) => ["succeeded", "failed", "canceled", "skipped"].includes(instance.state);
const ended = (run: PipelineRun, instance: PipelineInstance) => terminal(instance) && !run.attempts.some((attempt) => attempt.instanceId === instance.id && attempt.terminationUnconfirmed);
function stepOf(run: PipelineRun, instance: PipelineInstance): PipelineStep {
  const step = run.definition.steps.find((candidate) => candidate.id === instance.stepId);
  if (!step) throw new Error(`Missing step ${instance.stepId}`);
  return step;
}
function instanceOf(run: PipelineRun, id: string): PipelineInstance {
  const instance = run.instances.find((candidate) => candidate.id === id);
  if (!instance) throw new Error(`Missing instance ${id}`);
  return instance;
}
function predecessors(run: PipelineRun, instance: PipelineInstance): PipelineInstance[] {
  const step = stepOf(run, instance);
  return run.instances.filter((candidate) => step.needs.includes(candidate.stepId));
}
function eligible(run: PipelineRun, instance: PipelineInstance): boolean {
  const previous = predecessors(run, instance);
  return previous.every((candidate) => ended(run, candidate)) && (stepOf(run, instance).condition === "ended" || previous.every((candidate) => candidate.state === "succeeded"));
}
function budgetProblem(run: PipelineRun, step: PipelineStep): string | null {
  if (run.attempts.length >= run.definition.budget.maxAttempts) return "Budget exhausted: maximum attempts";
  if (run.reservedTokens + step.reserveTokens > run.definition.budget.reservedTokens) return "Budget exhausted: reserved tokens";
  if (run.reservedCostCents + step.reserveCostCents > run.definition.budget.reservedCostCents) return "Budget exhausted: reserved cost";
  return null;
}
function envelopeData(run: PipelineRun, instance: PipelineInstance) {
  return pipelineEnvelopeSchema.parse({ version: 1, runId: run.id, stepId: instance.stepId, instanceId: instance.id, cycle: run.cycle, inputs: run.inputs, item: instance.item, predecessors: predecessors(run, instance).map((previous) => ({ stepId: previous.stepId, instanceId: previous.id, state: previous.state, result: previous.result })) });
}
function admissionProblem(run: PipelineRun, instance: PipelineInstance): string | null {
  const step = stepOf(run, instance);
  if (step.kind === "script" && !step.scriptAllowed) return "Admission failed: script is not explicitly allowed";
  if (Buffer.byteLength(JSON.stringify(envelopeData(run, instance)), "utf8") > MAX_PIPELINE_ENVELOPE_BYTES) return "Admission failed: dispatch envelope exceeds 256KB";
  return null;
}

// Recompute derived state only after a complete transition. Unknown is never an ended dependency.
function convergeRun(run: PipelineRun): PipelineRun {
  let changed = true;
  while (changed) {
    changed = false;
    for (const instance of run.instances) {
      if (instance.state !== "waiting" && instance.state !== "needs_input") continue;
      const step = stepOf(run, instance);
      const previous = predecessors(run, instance);
      if (run.cancelRequested) {
        instance.state = "canceled";
        instance.note = "Run canceled before admission";
      } else if (step.condition === "success" && previous.every((candidate) => ended(run, candidate)) && previous.some((candidate) => candidate.state !== "succeeded")) {
        instance.state = "skipped";
        instance.note = "A success prerequisite did not succeed";
      } else if (eligible(run, instance)) {
        const problem = admissionProblem(run, instance) ?? (step.kind === "gate" ? null : budgetProblem(run, step));
        if (problem) {
          instance.state = "skipped";
          instance.note = problem;
        } else if (step.kind === "gate") {
          instance.state = "needs_input";
        }
      }
      if (terminal(instance)) changed = true;
    }
  }
  const unknown = run.instances.some((instance) => instance.state === "unknown");
  const executing = run.attempts.some(active);
  if (run.cancelRequested) run.state = unknown || executing ? "unknown" : "canceled";
  else if (run.paused) run.state = "paused";
  else if (unknown) run.state = "unknown";
  else if (executing) run.state = "running";
  else if (run.instances.some((instance) => instance.state === "needs_input")) run.state = "needs_input";
  else if (run.instances.some((instance) => instance.state === "waiting" && eligible(run, instance))) run.state = "running";
  else if (run.instances.some((instance) => instance.state === "failed" || instance.state === "canceled" || instance.note?.startsWith("Budget exhausted:") || instance.note?.startsWith("Admission failed:"))) run.state = "failed";
  else run.state = "succeeded";
  return run;
}
function finish(run: PipelineRun, now: Clock): PipelineRun {
  run.updatedAt = at(now);
  return validateRun(convergeRun(run));
}

export function createRun(value: PipelineDefinition, snapshots: PipelineBotSnapshot[] | Record<string, PipelineBotSnapshot>, inputs: PipelineInputs, requestKey: string, id = randomUUID(), now: Clock = new Date(), baseRef: string | null = null): PipelineRun {
  const definition = validateDefinition(value);
  const unauthorized = definition.steps.find((step) => step.kind === "script" && !step.scriptAllowed);
  if (unauthorized) throw new Error(`Script ${unauthorized.id} is not explicitly allowed; authorize it before starting the workflow`);
  if (definition.steps.some((step) => step.worktree) && !baseRef) throw new Error("Writable workflow requires a frozen Git commit before admission");
  const values = effectiveInputs(definition, inputs);
  const bots: Record<string, PipelineBotSnapshot> = {};
  for (const raw of Array.isArray(snapshots) ? snapshots : Object.values(snapshots)) {
    const snapshot = pipelineBotSnapshotSchema.parse(raw);
    if (Object.hasOwn(bots, snapshot.botId)) throw new Error(`Duplicate bot snapshot ${snapshot.botId}`);
    bots[snapshot.botId] = snapshot;
  }
  const instances: PipelineInstance[] = [];
  for (const step of definition.steps) {
    for (const botId of step.botIds) if (!Object.hasOwn(bots, botId)) throw new Error(`Unavailable bot snapshot ${botId}`);
    const items = step.mapInput ? values[step.mapInput] as string[] : [null];
    items.forEach((item, index) => instances.push({ id: step.mapInput ? `${step.id}:${index}` : step.id, stepId: step.id, mapIndex: step.mapInput ? index : null, item, generation: 0, state: "waiting", attemptId: null, fallbackIndex: 0, result: null, note: null, choice: null, decisions: [] }));
  }
  return finish({ version: 1, id, definition, bots, inputs: values, instances, attempts: [], revision: 1, state: "running", cycle: 0, reservedTokens: 0, reservedCostCents: 0, requestKey, baseRef, createdAt: at(now), updatedAt: at(now), paused: false, cancelRequested: false, notes: [] }, now);
}

export function readyInstances(run: PipelineRun): PipelineInstance[] {
  if (run.paused || run.cancelRequested || run.state === "unknown") return [];
  const slots = run.definition.budget.maxConcurrent - run.attempts.filter(active).length;
  return run.instances.filter((instance) => instance.state === "waiting" && eligible(run, instance) && stepOf(run, instance).kind !== "gate" && !budgetProblem(run, stepOf(run, instance))).slice(0, Math.max(0, slots));
}

export function buildEnvelope(run: PipelineRun, instanceId: string) {
  const instance = instanceOf(run, instanceId);
  const envelope = envelopeData(run, instance);
  if (Buffer.byteLength(JSON.stringify(envelope), "utf8") > MAX_PIPELINE_ENVELOPE_BYTES) throw new Error("Dispatch envelope exceeds 256KB");
  return envelope;
}

export function reserveAttempt(original: PipelineRun, instanceId: string, uuid: string, now: Clock = new Date()): PipelineRun {
  if (!readyInstances(original).some((instance) => instance.id === instanceId)) throw new Error(`Instance ${instanceId} is not ready for admission`);
  const run = structuredClone(original);
  const instance = instanceOf(run, instanceId);
  const step = stepOf(run, instance);
  if (step.kind === "script" && !step.scriptAllowed) throw new Error("Script is not explicitly allowed");
  if (run.attempts.some((attempt) => attempt.id === uuid || attempt.agentId === uuid)) throw new Error("Attempt identity is already reserved");
  buildEnvelope(run, instanceId);
  run.attempts.push({ id: uuid, instanceId, generation: instance.generation, botId: step.kind === "agent" ? step.botIds[instance.fallbackIndex] : null, agentId: uuid, messageId: uuid, turnId: null, state: "reserved", result: null, note: null, terminationUnconfirmed: false, reservedTokens: step.reserveTokens, reservedCostCents: step.reserveCostCents, createdAt: at(now), startedAt: null, endedAt: null });
  instance.attemptId = uuid;
  instance.state = "running";
  run.reservedTokens += step.reserveTokens;
  run.reservedCostCents += step.reserveCostCents;
  return finish(run, now);
}

export function beginAttempt(original: PipelineRun, attemptId: string, turnId: string | null, now: Clock = new Date()): PipelineRun {
  const current = original.attempts.find((attempt) => attempt.id === attemptId);
  if (!current || !active(current) || (current.turnId !== null && current.turnId !== turnId)) return original;
  if (current.state === "running" && current.turnId === turnId) return original;
  const run = structuredClone(original);
  const attempt = run.attempts.find((candidate) => candidate.id === attemptId)!;
  attempt.turnId = turnId;
  attempt.state = "running";
  attempt.startedAt = attempt.startedAt ?? at(now);
  return finish(run, now);
}

export type PipelineOutcome = "succeeded" | "failed" | "canceled";
export function completeAttempt(original: PipelineRun, attemptId: string, turnId: string | null, outcome: PipelineOutcome, result: string | null, now: Clock = new Date()): PipelineRun {
  const current = original.attempts.find((attempt) => attempt.id === attemptId);
  if (!current || !active(current)) return original;
  const currentInstance = instanceOf(original, current.instanceId);
  const step = stepOf(original, currentInstance);
  if (currentInstance.attemptId !== attemptId || current.generation !== currentInstance.generation) return original;
  if (step.kind === "agent" && (!turnId || (current.turnId !== null && current.turnId !== turnId))) return original;
  if (step.kind === "script" && turnId !== current.turnId) return original;
  if (!["succeeded", "failed", "canceled"].includes(outcome)) throw new Error("Unsupported attempt outcome");
  if (result !== null) pipelineResultSchema.parse(result);
  if (outcome === "succeeded" && step.kind === "agent" && !result?.trim()) throw new Error("Successful agent attempt requires a nonempty report");
  const run = structuredClone(original);
  const attempt = run.attempts.find((candidate) => candidate.id === attemptId)!;
  const instance = instanceOf(run, current.instanceId);
  attempt.state = outcome;
  attempt.turnId = turnId;
  attempt.result = result;
  attempt.endedAt = at(now);
  instance.state = outcome;
  instance.result = result;
  return finish(run, now);
}

export function decideGate(original: PipelineRun, instanceId: string, choice: string, now: Clock = new Date()): PipelineRun {
  const run = structuredClone(original);
  const instance = instanceOf(run, instanceId);
  const step = stepOf(run, instance);
  if (run.paused || run.cancelRequested || run.state === "unknown" || step.kind !== "gate" || instance.state !== "needs_input" || !eligible(run, instance)) throw new Error("Gate is not awaiting a decision");
  if (!step.choices.includes(choice)) throw new Error("Choice is not configured for this gate");
  instance.choice = choice;
  instance.decisions.push({ generation: instance.generation, choice, at: at(now) });
  instance.state = choice === step.successChoice ? "succeeded" : "failed";
  instance.result = choice;
  return finish(run, now);
}

export function pauseRun(original: PipelineRun, now: Clock = new Date()): PipelineRun {
  if (original.paused) return original;
  if (["succeeded", "failed", "canceled"].includes(original.state)) throw new Error("Cannot pause an ended run");
  return finish({ ...structuredClone(original), paused: true }, now);
}
export function resumeRun(original: PipelineRun, now: Clock = new Date()): PipelineRun {
  if (!original.paused) return original;
  return finish({ ...structuredClone(original), paused: false }, now);
}

export function retryInstance(original: PipelineRun, instanceId: string, now: Clock = new Date()): PipelineRun {
  const run = structuredClone(original);
  const instance = instanceOf(run, instanceId);
  const step = stepOf(run, instance);
  if (run.cancelRequested || instance.state !== "failed" || step.kind === "gate") throw new Error("Retry requires a confirmed failed execution");
  if (run.attempts.some((attempt) => attempt.instanceId === instanceId && attempt.terminationUnconfirmed)) throw new Error("Cannot retry while previous execution termination remains unconfirmed");
  const descendants = descendantSteps(run, instance.stepId);
  descendants.delete(instance.stepId);
  const children = run.instances.filter((candidate) => descendants.has(candidate.stepId));
  if (children.some((candidate) => candidate.attemptId !== null || candidate.choice !== null || !["waiting", "skipped"].includes(candidate.state))) throw new Error("Descendants have already advanced; use whole-step rework before retrying");
  for (const child of children) if (child.state === "skipped" && child.note === "A success prerequisite did not succeed") {
    child.state = "waiting";
    child.note = null;
  }
  if (step.kind === "agent" && instance.fallbackIndex + 1 < step.botIds.length) instance.fallbackIndex++;
  instance.state = "waiting";
  instance.result = null;
  instance.note = null;
  instance.attemptId = null;
  return finish(run, now);
}

function descendantSteps(run: PipelineRun, stepId: string): Set<string> {
  const affected = new Set([stepId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const step of run.definition.steps) if (!affected.has(step.id) && step.needs.some((id) => affected.has(id))) { affected.add(step.id); changed = true; }
  }
  return affected;
}

export function reworkStep(original: PipelineRun, stepId: string, now: Clock = new Date()): PipelineRun {
  const run = structuredClone(original);
  if (!run.definition.steps.some((step) => step.id === stepId)) throw new Error(`Missing step ${stepId}`);
  if (run.cancelRequested) throw new Error("Canceled runs cannot be reworked");
  if (run.cycle >= run.definition.maxCycles) throw new Error("Maximum rework cycles reached");
  const affected = descendantSteps(run, stepId);
  if (run.attempts.some((attempt) => affected.has(instanceOf(run, attempt.instanceId).stepId) && attempt.terminationUnconfirmed)) throw new Error("Cannot rework while previous execution termination remains unconfirmed");
  if (run.instances.some((instance) => affected.has(instance.stepId) && (instance.state === "running" || instance.state === "unknown"))) throw new Error("Rework cannot reset active or unknown attempts");
  if (run.instances.filter((instance) => instance.stepId === stepId).some((instance) => !terminal(instance))) throw new Error("Rework requires an ended step");
  run.cycle++;
  for (const instance of run.instances) if (affected.has(instance.stepId)) {
    instance.generation++;
    instance.state = "waiting";
    instance.result = null;
    instance.choice = null;
    instance.note = null;
    instance.attemptId = null;
    instance.fallbackIndex = 0;
  }
  return finish(run, now);
}

export function markAttemptUnknown(original: PipelineRun, attemptId: string, note: string, now: Clock = new Date()): PipelineRun {
  const current = original.attempts.find((attempt) => attempt.id === attemptId);
  if (!current || !active(current)) return original;
  if (!note.trim() || note.length > 2_000) throw new Error("Unknown execution requires a note of 1-2000 characters");
  const run = structuredClone(original);
  const attempt = run.attempts.find((candidate) => candidate.id === attemptId)!;
  attempt.state = "unknown";
  attempt.terminationUnconfirmed = true;
  attempt.note = note;
  const instance = instanceOf(run, attempt.instanceId);
  instance.state = "unknown";
  instance.note = note;
  return finish(run, now);
}
export function recoverRun(original: PipelineRun, now: Clock = new Date()): PipelineRun {
  let run = original;
  for (const attempt of original.attempts.filter(active)) run = markAttemptUnknown(run, attempt.id, "Execution interrupted; inspect the recorded identity before acknowledging", now);
  return run;
}
export function acknowledgeUnknown(original: PipelineRun, instanceId: string, note: string, now: Clock = new Date()): PipelineRun {
  if (!note.trim() || note.length > 2_000) throw new Error("Acknowledgement requires a note of 1-2000 characters");
  const run = structuredClone(original);
  const instance = instanceOf(run, instanceId);
  const attempt = run.attempts.find((candidate) => candidate.id === instance.attemptId);
  if (instance.state !== "unknown" || !attempt || attempt.state !== "unknown") throw new Error("Instance has no unknown attempt to acknowledge");
  attempt.state = "failed";
  attempt.note = `Acknowledged without termination proof: ${note}`.slice(0, 2_000);
  attempt.endedAt = at(now);
  instance.state = "failed";
  instance.note = attempt.note;
  return finish(run, now);
}
export function cancelRun(original: PipelineRun, now: Clock = new Date()): PipelineRun {
  if (original.cancelRequested) return original;
  return finish({ ...structuredClone(original), cancelRequested: true }, now);
}

// The runtime must verify exact recorded identity and host termination before calling this transition.
export function confirmAttemptStopped(original: PipelineRun, attemptId: string, note: string, now: Clock = new Date()): PipelineRun {
  const current = original.attempts.find((attempt) => attempt.id === attemptId);
  if (!current || (!active(current) && current.state !== "unknown" && !current.terminationUnconfirmed)) return original;
  if (!note.trim() || note.length > 2_000) throw new Error("Confirmed termination requires a note of 1-2000 characters");
  const run = structuredClone(original);
  const attempt = run.attempts.find((candidate) => candidate.id === attemptId)!;
  const instance = instanceOf(run, attempt.instanceId);
  if (instance.attemptId !== attemptId || instance.generation !== attempt.generation) throw new Error("Confirmed termination does not match the current attempt generation");
  attempt.state = "canceled";
  attempt.terminationUnconfirmed = false;
  attempt.note = note;
  attempt.endedAt = at(now);
  instance.state = "canceled";
  instance.note = note;
  return finish(run, now);
}
