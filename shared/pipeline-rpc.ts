import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { pipelineDefinitionSchema, pipelineIdSchema, pipelineInputsSchema, pipelineRunSchema, pipelineStartFailuresSchema } from "./pipelines";

export const pipelineListRpc = defineRpc({ name: "botwise.pipelines.list", input: z.object({}).strict(), output: z.object({ definitions: z.array(pipelineDefinitionSchema), runs: z.array(pipelineRunSchema), failures: pipelineStartFailuresSchema.default([]), schedulingBlocked: z.string().nullable().default(null) }) });
export const pipelineSaveRpc = defineRpc({ name: "botwise.pipelines.save", input: z.object({ definition: pipelineDefinitionSchema, expectedRevision: z.number().int().min(0).nullable().optional() }).strict(), output: z.object({ definition: pipelineDefinitionSchema }) });
export const pipelineStartRpc = defineRpc({ name: "botwise.pipelines.start", input: z.object({ definitionId: pipelineIdSchema, expectedDefinitionRevision: z.number().int().positive(), inputs: pipelineInputsSchema, requestKey: z.string().trim().min(1).max(200) }).strict(), output: z.object({ run: pipelineRunSchema }) });
export const pipelineActionSchema = z.object({ runId: pipelineIdSchema, expectedRevision: z.number().int().min(0), action: z.enum(["pause", "resume", "cancel", "retry", "rework", "acknowledge", "gate"]), instanceId: z.string().min(1).max(51).optional(), stepId: z.string().min(1).max(48).optional(), choice: z.string().min(1).max(120).optional(), note: z.string().trim().min(1).max(2_000).optional() }).strict();
export type PipelineAction = z.infer<typeof pipelineActionSchema>;
export const pipelineActionRpc = defineRpc({ name: "botwise.pipelines.action", input: pipelineActionSchema, output: z.object({ run: pipelineRunSchema }) });
