import { pipelineDefinitionSchema, pipelineInputsSchema, type PipelineDefinition, type PipelineInputs, type PipelineStep, type PipelineRun } from "../shared/pipelines";
import type { PipelineAction } from "../shared/pipeline-rpc";
import { defaultRecurrence, recurrenceError } from "../shared/automation-recurrence";

export const NEW_PIPELINE_ID = "00000000-0000-0000-0000-000000000000";

export type ReviewedRunAction = Omit<PipelineAction, "runId">;
type ConfirmationRun = Pick<PipelineRun, "id" | "revision"> & { instances: Pick<PipelineRun["instances"][number], "id" | "generation" | "attemptId">[] };
export type RunConfirmation = { runId: string; action: ReviewedRunAction; instances: ConfirmationRun["instances"] };
export function captureRunConfirmation(run: ConfirmationRun, action: Omit<ReviewedRunAction, "expectedRevision">): RunConfirmation {
  return { runId: run.id, action: { ...action, expectedRevision: run.revision }, instances: run.instances.map(({ id, generation, attemptId }) => ({ id, generation, attemptId })) };
}
export function confirmationIsStale(confirmation: RunConfirmation, run: ConfirmationRun): boolean {
  return confirmation.runId !== run.id || confirmation.action.expectedRevision !== run.revision || confirmation.instances.length !== run.instances.length || confirmation.instances.some((previous) => !run.instances.some((current) => current.id === previous.id && current.generation === previous.generation && current.attemptId === previous.attemptId));
}
export function confirmedRunAction(confirmation: RunConfirmation, run: ConfirmationRun): ReviewedRunAction {
  if (confirmationIsStale(confirmation, run)) throw new Error("Run changed. Review the latest state and open a new confirmation.");
  return { ...confirmation.action };
}
export function compileStartRequest(definition: PipelineDefinition, overrides: PipelineInputs) {
  return { definitionId: definition.id, inputs: compileStartInputs(definition, overrides), expectedDefinitionRevision: definition.revision };
}

export function newPipelineDefinition(): PipelineDefinition {
  return { version: 1, id: NEW_PIPELINE_ID, revision: 0, name: "", description: "", cwd: "", inputs: {}, requiredInputs: [], steps: [], schedule: null, active: false, budget: { maxConcurrent: 1, maxAttempts: 20, reservedTokens: 100_000, reservedCostCents: 1_000 }, maxCycles: 1 };
}

export type InputRow = { name: string; kind: "text" | "list"; value: string; required: boolean };
export function inputRows(definition: Pick<PipelineDefinition, "inputs" | "requiredInputs">): InputRow[] {
  return [...new Set([...Object.keys(definition.inputs), ...definition.requiredInputs])].map((name) => {
    const value = definition.inputs[name];
    return { name, kind: Array.isArray(value) ? "list" : "text", value: Array.isArray(value) ? value.join("\n") : value ?? "", required: definition.requiredInputs.includes(name) };
  });
}
export function parseLines(value: string): string[] {
  return value === "" ? [] : value.replace(/\r\n?/g, "\n").split("\n");
}
export function compileInputRows(rows: InputRow[]): Pick<PipelineDefinition, "inputs" | "requiredInputs"> {
  const inputs: PipelineInputs = {};
  const requiredInputs: string[] = [];
  for (const row of rows) {
    if (Object.hasOwn(inputs, row.name)) throw new Error(`Duplicate input ${row.name}`);
    Object.defineProperty(inputs, row.name, { value: row.kind === "list" ? parseLines(row.value) : row.value, enumerable: true, configurable: true, writable: true });
    if (row.required) requiredInputs.push(row.name);
  }
  return { inputs: pipelineInputsSchema.parse(inputs), requiredInputs };
}
export function newPipelineStep(id: string, kind: PipelineStep["kind"] = "agent"): PipelineStep {
  return { id, title: "New step", kind, task: "", needs: [], condition: "success", mapInput: null, botIds: [], worktree: false, executable: null, args: [], scriptAllowed: false, question: "", choices: kind === "gate" ? ["Continue", "Stop"] : [], successChoice: kind === "gate" ? "Continue" : null, timeoutSeconds: 600, reserveTokens: 1_000, reserveCostCents: 100 };
}
export function switchStepKind(step: PipelineStep, kind: PipelineStep["kind"]): PipelineStep {
  if (step.kind === kind) return step;
  return { ...newPipelineStep(step.id, kind), title: step.title, needs: step.needs, condition: step.condition, mapInput: step.mapInput, timeoutSeconds: step.timeoutSeconds, reserveTokens: step.reserveTokens, reserveCostCents: step.reserveCostCents };
}
export function reorderSteps<T>(steps: T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (index < 0 || index >= steps.length || target < 0 || target >= steps.length) return steps;
  const next = [...steps];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}
export function removePipelineStep(steps: PipelineStep[], id: string): PipelineStep[] {
  return steps.filter((step) => step.id !== id).map((step) => ({ ...step, needs: step.needs.filter((need) => need !== id) }));
}
export function compileStartInputs(definition: PipelineDefinition, overrides: PipelineInputs): PipelineInputs {
  const values = pipelineInputsSchema.parse({ ...definition.inputs, ...overrides });
  for (const name of definition.requiredInputs) if (!Object.hasOwn(values, name) || (typeof values[name] === "string" && !values[name].trim())) throw new Error(`Required input ${name} is missing`);
  for (const step of definition.steps) if (step.mapInput && !Array.isArray(values[step.mapInput])) throw new Error(`Mapped input ${step.mapInput} must be a nonempty list`);
  return values;
}
export function validateEditorDefinition(value: PipelineDefinition, availableBotIds?: string[]): PipelineDefinition {
  const checked = pipelineDefinitionSchema.safeParse(value);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    throw new Error(`${issue.path.join(" > ") || "Workflow"}: ${issue.message}`);
  }
  const definition = checked.data;
  const steps = new Map(definition.steps.map((step) => [step.id, step]));
  if (steps.size !== definition.steps.length) throw new Error("Use a unique ID for every step");
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) throw new Error(`Prerequisite cycle at ${id}`);
    if (visited.has(id)) return;
    const step = steps.get(id);
    if (!step) throw new Error(`Missing prerequisite ${id}`);
    visiting.add(id);
    step.needs.forEach(visit);
    visiting.delete(id);
    visited.add(id);
  };
  definition.steps.forEach((step) => {
    visit(step.id);
    if (step.mapInput && !Array.isArray(definition.inputs[step.mapInput])) throw new Error(`Mapped input ${step.mapInput} must be a declared list`);
    if (availableBotIds && step.botIds.some((id) => !availableBotIds.includes(id))) throw new Error(`Choose an available bot for ${step.title}`);
  });
  if (definition.schedule) {
    const schedule = definition.schedule;
    const problem = recurrenceError({ ...defaultRecurrence(schedule.kind), time: schedule.time, minute: schedule.time.slice(3), weekdays: [schedule.day], cron: schedule.cron });
    if (problem) throw new Error(problem);
    if (schedule.timezone) new Intl.DateTimeFormat("en", { timeZone: schedule.timezone });
  }
  if (definition.active && definition.schedule) compileStartInputs(definition, {});
  return definition;
}
