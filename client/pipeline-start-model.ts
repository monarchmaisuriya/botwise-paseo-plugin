import type { PipelineInputs, PipelineRun } from "../shared/pipelines";

export type PendingPipelineStart = { definitionId: string; expectedDefinitionRevision: number; inputs: PipelineInputs; requestKey: string };
export function savedPipelineStart(pending: PendingPipelineStart | null, definitionId: string, expectedDefinitionRevision: number, inputs: PipelineInputs, requestKey: string): PendingPipelineStart {
  if (pending) throw new Error("Resolve the saved start request before starting different work.");
  return { definitionId, expectedDefinitionRevision, inputs: structuredClone(inputs), requestKey };
}
export function confirmedPipelineStart(pending: PendingPipelineStart | null, runs: PipelineRun[]): PipelineRun | undefined {
  return pending ? runs.find((run) => run.definition.id === pending.definitionId && run.requestKey === pending.requestKey) : undefined;
}
export function canAbandonPipelineStart(reviewed: { requestKey: string; revision: string }, pending: PendingPipelineStart | null, revision: string): boolean {
  return !!pending && reviewed.requestKey === pending.requestKey && reviewed.revision === revision;
}
