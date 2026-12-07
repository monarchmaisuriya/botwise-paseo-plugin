import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { pipelineIdSchema, pipelineInputsSchema } from "./pipelines";

export const pipelineStartSettings = defineSettings({
  id: "workflow-start-request",
  scope: "device",
  version: 1,
  schema: z.object({ pending: z.object({ definitionId: pipelineIdSchema, expectedDefinitionRevision: z.number().int().positive(), inputs: pipelineInputsSchema, requestKey: z.string().min(1).max(200) }).nullable().default(null) }),
  migrate: (values) => values,
});
