import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { captureRunConfirmation, confirmationIsStale, confirmedRunAction } from "./pipeline-editor-model";

it("puts recovery evidence before step disclosures and routes reconciliation through reviewed cancellation", () => {
  const source = readFileSync(new URL("./pipeline-run.tsx", import.meta.url), "utf8");
  expect(source).toContain("const recovery = pipelineRecoverySummary(run)");
  expect(source).toContain('>Recovery overview</Text>');
  expect(source.indexOf('Recovery overview')).toBeLessThan(source.indexOf('Steps and mapped instances'));
  expect(source).toContain('recovery.attempts.map');
  expect(source).toContain('label="Reconcile cancellation…"');
  expect(source).toContain('recovery.attempts.length > 0 && run.cancelRequested');
  expect(source).toContain('(!ended || recovery.attempts.length > 0) && !run.cancelRequested');
  expect(source).toContain('onPress={() => setCancel(captureRunConfirmation(run, { action: "cancel" }))}');
  expect(source).toContain('disabled={pending || confirmationIsStale(cancel, run)}');
  expect(source).toContain('const action = confirmedRunAction(cancel, run); setCancel(null); void act(action);');
});

it("keeps inspection read-only and visibly distinguishes recorded timestamps from termination proof", () => {
  const source = readFileSync(new URL("./pipeline-run.tsx", import.meta.url), "utf8");
  const overview = source.slice(source.indexOf('{recovery.needed ?'), source.indexOf('{run.definition.steps.some'));
  expect(overview).toContain('onPress={() => onOpenAgent(attempt.agentId)}');
  expect(overview).toContain('Exact turn: {attempt.turnId ?? "unknown / not recorded"}');
  expect(overview).toContain('Recorded end time: {attempt.endedAt ?? "not recorded"}');
  expect(overview).toContain('Recorded evidence: {attempt.note ?? "No termination note recorded."}');
  expect(overview).toContain('Termination: {attempt.termination}');
  expect(overview).not.toContain('act(');
  expect(overview).not.toContain('onAction(');
  expect(overview).not.toContain('archive(');
});

it("rejects reconciliation confirmation after polling changes the reviewed revision", () => {
  const run = { id: "run-one", revision: 4, cancelRequested: true, instances: [{ id: "review", generation: 0, attemptId: "attempt-one" }] };
  const confirmation = captureRunConfirmation(run, { action: "cancel" });
  expect(confirmedRunAction(confirmation, run)).toEqual({ action: "cancel", expectedRevision: 4 });
  expect(confirmationIsStale(confirmation, { ...run, revision: 5 })).toBe(true);
  expect(() => confirmedRunAction(confirmation, { ...run, revision: 5 })).toThrow("Run changed");
});
