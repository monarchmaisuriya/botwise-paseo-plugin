import { z } from "zod";
import { botIdSchema } from "./bots";
import { scheduleSchema } from "./items";

export const MAX_PIPELINE_STEPS = 40;
export const MAX_PIPELINE_INSTANCES = 800;
export const MAX_PIPELINE_ATTEMPTS = 200;
export const MAX_PIPELINE_RESULT_BYTES = 65_536;
export const MAX_PIPELINE_ENVELOPE_BYTES = 262_144;
export const MAX_PIPELINE_DEFINITIONS = 100;
export const MAX_PIPELINE_RUNS = 1_000;
export const pipelineIdSchema = z.string().uuid();
export const pipelineNameSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/).refine((value) => !["constructor", "prototype", "__proto__"].includes(value), "Reserved name");
const text = (max: number) => z.string().max(max).refine((value) => !value.includes("\0"), "Text must not contain NUL");
const absolutePath = text(4_096).min(1).startsWith("/");
const count = (max: number) => z.number().int().min(1).max(max);
const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const stamp = z.string().datetime();
export const pipelineInputsSchema = z.record(pipelineNameSchema, z.union([text(2_000), z.array(text(2_000)).min(1).max(20)])).refine((value) => Object.keys(value).length <= 20, "At most 20 inputs are allowed");
export type PipelineInputs = z.infer<typeof pipelineInputsSchema>;
export const pipelineBudgetSchema = z.object({ maxConcurrent: count(8), maxAttempts: count(MAX_PIPELINE_ATTEMPTS), reservedTokens: count(10_000_000), reservedCostCents: count(1_000_000) }).strict();
export const pipelineStepSchema = z.object({
  id: pipelineNameSchema,
  title: text(120).trim().min(1),
  task: text(8_000).default(""),
  kind: z.enum(["agent", "script", "gate"]),
  needs: z.array(pipelineNameSchema).max(MAX_PIPELINE_STEPS).default([]),
  condition: z.enum(["success", "ended"]).default("success"),
  mapInput: pipelineNameSchema.nullable().default(null),
  botIds: z.array(botIdSchema).max(8).default([]),
  worktree: z.boolean().default(false),
  executable: absolutePath.nullable().default(null),
  args: z.array(text(2_000)).max(32).default([]),
  scriptAllowed: z.boolean().default(false),
  question: text(2_000).default(""),
  choices: z.array(text(120).trim().min(1)).max(10).default([]),
  successChoice: text(120).nullable().default(null),
  timeoutSeconds: count(3_600).default(600),
  reserveTokens: count(10_000_000).default(1_000),
  reserveCostCents: count(1_000_000).default(100),
}).strict().superRefine((step, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: "custom", message });
  if (new Set(step.needs).size !== step.needs.length) issue("Duplicate prerequisites");
  if (new Set(step.botIds).size !== step.botIds.length) issue("Duplicate fallback bots");
  if (step.kind === "agent" && (!step.task.trim() || !step.botIds.length)) issue("Agent steps require a task and at least one bot");
  if (step.kind !== "agent" && (step.botIds.length || step.worktree || step.task)) issue("Only agent steps accept task, bots or worktrees");
  if (step.kind === "script" && !step.executable) issue("Script steps require an absolute executable");
  if (step.kind !== "script" && (step.executable !== null || step.args.length || step.scriptAllowed)) issue("Only script steps accept executable, args or script permission");
  if (step.kind === "gate" && (!step.question.trim() || step.choices.length < 2 || !step.successChoice || !step.choices.includes(step.successChoice))) issue("Gate requires a question, at least two choices and a configured success choice");
  if (new Set(step.choices).size !== step.choices.length) issue("Duplicate gate choices");
  if (step.kind !== "gate" && (step.question || step.choices.length || step.successChoice !== null)) issue("Only gate steps accept question and choices");
});
export type PipelineStep = z.infer<typeof pipelineStepSchema>;
export const pipelineDefinitionSchema = z.object({
  version: z.literal(1), id: pipelineIdSchema, revision,
  name: text(120).trim().min(1), description: text(4_000).default(""), cwd: absolutePath,
  inputs: pipelineInputsSchema.default({}), requiredInputs: z.array(pipelineNameSchema).max(20).default([]),
  steps: z.array(pipelineStepSchema).min(1).max(MAX_PIPELINE_STEPS),
  schedule: scheduleSchema.nullable().default(null), active: z.boolean().default(false),
  budget: pipelineBudgetSchema, maxCycles: count(10).default(1),
}).strict();
export type PipelineDefinition = z.infer<typeof pipelineDefinitionSchema>;
export const pipelineBotSnapshotSchema = z.object({
  botId: botIdSchema, name: text(120).min(1), provider: text(200).min(1), model: text(200).min(1),
  modeId: text(200).min(1).nullable(), thinkingOptionId: text(200).min(1).nullable(),
  providerOptions: z.record(text(120).min(1).refine((value) => !["__proto__", "prototype", "constructor"].includes(value)), z.union([text(512), z.boolean()])).refine((value) => Object.keys(value).length <= 32),
  instructions: text(256_000).min(1),
}).strict();
export type PipelineBotSnapshot = z.infer<typeof pipelineBotSnapshotSchema>;
export const pipelineInstanceStateSchema = z.enum(["waiting", "running", "needs_input", "succeeded", "failed", "canceled", "skipped", "unknown"]);
export const pipelineAttemptStateSchema = z.enum(["reserved", "running", "succeeded", "failed", "canceled", "unknown"]);
export const pipelineResultSchema = text(MAX_PIPELINE_RESULT_BYTES).refine((value) => new TextEncoder().encode(value).byteLength <= MAX_PIPELINE_RESULT_BYTES, "Result exceeds 64KB");
export const pipelineAttemptSchema = z.object({
  id: pipelineIdSchema, instanceId: z.string().regex(/^[a-z][a-z0-9_-]{0,47}(?::(?:[0-9]|1[0-9]))?$/),
  generation: z.number().int().min(0).max(10), botId: botIdSchema.nullable(), agentId: pipelineIdSchema,
  messageId: pipelineIdSchema, turnId: text(200).min(1).nullable(), state: pipelineAttemptStateSchema,
  result: pipelineResultSchema.nullable(), note: text(2_000).nullable(),
  terminationUnconfirmed: z.boolean().default(false),
  reservedTokens: z.number().int().min(0).max(10_000_000), reservedCostCents: z.number().int().min(0).max(1_000_000),
  createdAt: stamp, startedAt: stamp.nullable(), endedAt: stamp.nullable(),
}).strict();
export type PipelineAttempt = z.infer<typeof pipelineAttemptSchema>;
const gateDecisionSchema = z.object({ generation: z.number().int().min(0).max(10), choice: text(120).min(1), at: stamp }).strict();
export const pipelineInstanceSchema = z.object({
  id: pipelineAttemptSchema.shape.instanceId, stepId: pipelineNameSchema, mapIndex: z.number().int().min(0).max(19).nullable(), item: text(2_000).nullable(),
  generation: z.number().int().min(0).max(10), state: pipelineInstanceStateSchema,
  attemptId: pipelineIdSchema.nullable(), fallbackIndex: z.number().int().min(0).max(7),
  result: pipelineResultSchema.nullable(), note: text(2_000).nullable(), choice: text(120).nullable(),
  decisions: z.array(gateDecisionSchema).max(11),
}).strict();
export type PipelineInstance = z.infer<typeof pipelineInstanceSchema>;
export const pipelineRunSchema = z.object({
  version: z.literal(1), id: pipelineIdSchema, definition: pipelineDefinitionSchema,
  bots: z.record(botIdSchema, pipelineBotSnapshotSchema).refine((value) => Object.keys(value).length <= 320),
  inputs: pipelineInputsSchema, instances: z.array(pipelineInstanceSchema).min(1).max(MAX_PIPELINE_INSTANCES),
  attempts: z.array(pipelineAttemptSchema).max(MAX_PIPELINE_ATTEMPTS), revision,
  state: z.enum(["running", "paused", "needs_input", "succeeded", "failed", "canceled", "unknown"]),
  cycle: z.number().int().min(0).max(10), reservedTokens: z.number().int().min(0).max(10_000_000), reservedCostCents: z.number().int().min(0).max(1_000_000),
  requestKey: text(200).min(1), createdAt: stamp, updatedAt: stamp,
  baseRef: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/, "Expected a frozen full Git commit hash").nullable().default(null),
  paused: z.boolean(), cancelRequested: z.boolean(), notes: z.array(text(2_000).min(1)).max(200),
}).strict();
export type PipelineRun = z.infer<typeof pipelineRunSchema>;
export const pipelineEnvelopeSchema = z.object({
  version: z.literal(1), runId: pipelineIdSchema, stepId: pipelineNameSchema, instanceId: pipelineAttemptSchema.shape.instanceId,
  cycle: z.number().int().min(0).max(10), inputs: pipelineInputsSchema, item: text(2_000).nullable(),
  predecessors: z.array(z.object({ stepId: pipelineNameSchema, instanceId: pipelineAttemptSchema.shape.instanceId, state: pipelineInstanceStateSchema, result: pipelineResultSchema.nullable() }).strict()).max(MAX_PIPELINE_INSTANCES),
}).strict();
export type PipelineEnvelope = z.infer<typeof pipelineEnvelopeSchema>;
export const pipelineStartFailureSchema = z.object({ definitionId: pipelineIdSchema, requestKey: text(200).min(1), note: text(2_000).min(1), at: stamp }).strict();
export type PipelineStartFailure = z.infer<typeof pipelineStartFailureSchema>;
export const MAX_PIPELINE_START_FAILURES = 1_000;
export const pipelineStartFailuresSchema = z.array(pipelineStartFailureSchema).max(MAX_PIPELINE_START_FAILURES);
