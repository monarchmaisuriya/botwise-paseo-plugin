import type { PipelineRun } from "../shared/pipelines";

export function pipelineRecoverySummary(run: PipelineRun) {
  const attempts = run.attempts.filter((attempt) => attempt.state === "unknown" || attempt.terminationUnconfirmed).map((attempt) => {
    const instance = run.instances.find((row) => row.id === attempt.instanceId);
    return {
      id: attempt.id, instanceId: attempt.instanceId, generation: attempt.generation,
      agentId: attempt.agentId, messageId: attempt.messageId, turnId: attempt.turnId,
      state: attempt.state, endedAt: attempt.endedAt, note: attempt.note,
      termination: "Unconfirmed. Recorded end time is not termination proof.",
      canOpenAgent: run.definition.steps.some((step) => step.id === instance?.stepId && step.kind === "agent"),
    };
  });
  return { needed: run.state === "unknown" || attempts.length > 0, attempts };
}
