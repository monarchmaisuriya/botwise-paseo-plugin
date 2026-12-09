import { useState } from "react";
import { Text, View } from "react-native";
import { TextInput } from "@getpaseo/plugin/client/ui";
import type { PipelineInstance, PipelineRun, PipelineStep } from "../shared/pipelines";
import { captureRunConfirmation, confirmationIsStale, confirmedRunAction, type ReviewedRunAction, type RunConfirmation } from "./pipeline-editor-model";
import { pipelineRecoverySummary } from "./pipeline-recovery";
import { Badge, Button, Disclosure, errorText, Field, type Styles } from "./ui";

export type PipelineRunAction = ReviewedRunAction;
export type PipelineRunViewProps = {
  run: PipelineRun;
  onAction(action: PipelineRunAction): Promise<unknown>;
  onOpenAgent(agentId: string): void;
  onBack(): void;
  styles: Styles;
  error?: string | null;
  refreshing?: boolean;
  onRefresh?(): void;
};

function ConfirmationStatus({ confirmation, run, styles }: { confirmation: RunConfirmation; run: PipelineRun; styles: Styles }) {
  return <Text accessibilityRole={confirmationIsStale(confirmation, run) ? "alert" : undefined} style={styles.warning}>{confirmationIsStale(confirmation, run) ? "Run changed since this confirmation opened. Close it, inspect the latest state and attempt history, then review the action again. Your inspection note is kept." : `Reviewing run revision ${confirmation.action.expectedRevision}.`}</Text>;
}

export function PipelineRunView({ run, onAction, onOpenAgent, onBack, styles, error, refreshing, onRefresh }: PipelineRunViewProps) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [cancel, setCancel] = useState<RunConfirmation | null>(null);
  const ended = ["succeeded", "failed", "canceled"].includes(run.state);
  const recovery = pipelineRecoverySummary(run);
  const act = async (action: PipelineRunAction) => {
    setPending(true); setFailure(null);
    try { await onAction(action); } catch (cause) { setFailure(errorText(cause)); } finally { setPending(false); }
  };
  const counts = run.instances.reduce<Record<string, number>>((result, instance) => ({ ...result, [instance.state]: (result[instance.state] ?? 0) + 1 }), {});
  return <View style={styles.stack}>
    <View style={styles.row}><Button label="Back to runs" kind="quiet" styles={styles} onPress={onBack} /></View>
    <Text accessibilityRole="header" style={styles.heading}>{run.definition.name}</Text>
    <View style={styles.row}><Badge label={run.state.replace("_", " ")} styles={styles} />{Object.entries(counts).map(([state, count]) => <Text key={state} style={styles.small}>{count} {state.replace("_", " ")}</Text>)}</View>
    <Text style={styles.small}>Started {run.createdAt} · revision {run.revision} · rework {run.cycle}/{run.definition.maxCycles}</Text>
    {refreshing ? <Text accessibilityLiveRegion="polite" style={styles.muted}>Refreshing run…</Text> : null}
    {error || failure ? <View style={styles.banner}><Text accessibilityRole="alert" style={styles.danger}>{failure ?? error}</Text>{onRefresh ? <Button label="Refresh run state" styles={styles} onPress={onRefresh} /> : null}</View> : null}
    {run.state === "succeeded" ? <Text style={styles.muted}>Execution succeeded. Reports are not independent verification of deliverables or external effects.</Text> : null}
    {run.state === "unknown" ? <Text style={styles.warning}>Execution is uncertain. Inspect exact attempt identities before acknowledging. Unknown work is never automatically retried.</Text> : null}
    {recovery.needed ? <View style={styles.panel}>
      <Text accessibilityRole="header" style={styles.section}>Recovery overview</Text>
      <Text selectable style={styles.small}>Run: {run.id}{"\n"}Recorded revision: {run.revision} · {recovery.attempts.length} uncertain attempts</Text>
      <Text style={styles.warning}>Outcome and termination remain uncertain. Acknowledgement records failure, not success or proof that execution stopped. Unknown work is never automatically retried.</Text>
      {!recovery.attempts.length ? <Text style={styles.warning}>No uncertain attempt identity is recorded. Inspect run notes and attempt history; do not infer that no work started.</Text> : null}
      {recovery.attempts.map((attempt) => <View key={attempt.id} style={styles.listRow}>
        <Text style={styles.title}>{attempt.instanceId} · generation {attempt.generation} · recorded {attempt.state}</Text>
        <Text selectable style={styles.small}>Attempt: {attempt.id}{"\n"}Agent/process identity: {attempt.agentId}{"\n"}Initial message: {attempt.messageId}{"\n"}Exact turn: {attempt.turnId ?? "unknown / not recorded"}{"\n"}Recorded end time: {attempt.endedAt ?? "not recorded"}</Text>
        <Text style={styles.warning}>Termination: {attempt.termination}</Text>
        <Text selectable style={styles.body}>Recorded evidence: {attempt.note ?? "No termination note recorded."}</Text>
        {attempt.canOpenAgent ? <Button label={`Inspect exact agent ${attempt.agentId}`} kind="quiet" styles={styles} onPress={() => onOpenAgent(attempt.agentId)} /> : <Text style={styles.small}>Script process identity is recorded above; no native chat is available.</Text>}
      </View>)}
      <Text style={styles.body}>Inspect: compare the exact identities, recorded evidence and external effects before deciding. Reading history does not resume execution.</Text>
      <Text style={styles.body}>{run.cancelRequested ? "Reconcile cancellation below" : "Review Cancel run below"} to request termination through the existing owned-attempt checks. This can archive native agents; it is not read-only inspection and cannot undo external effects. Missing proof remains uncertain.</Text>
      <Text style={styles.body}>Record inspection: for an unknown instance, add an inspection note under Steps and mapped instances before acknowledging as failed. Retry and rework remain blocked while termination is unconfirmed; confirmed termination alone does not verify external effects or make replay safe.</Text>
      {onRefresh ? <Button label="Refresh recorded run" styles={styles} disabled={pending || refreshing} onPress={onRefresh} /> : null}
    </View> : null}
    {run.definition.steps.some((step) => step.kind === "agent") ? <Disclosure title="Native execution and recovery limits" styles={styles}><Text style={styles.small}>Native attempts use frozen launch settings. Interactive resume, refresh and import are refused because this host cannot verify all saved settings on reopen; interrupted work remains unknown. Read history without resuming execution.</Text></Disclosure> : null}
    {(!ended || recovery.attempts.length > 0) && !run.cancelRequested ? <View style={styles.row}>
      {!ended ? <Button label={pending ? "Updating…" : run.paused ? "Resume run" : "Pause new attempts"} kind="primary" styles={styles} disabled={pending} onPress={() => void act({ action: run.paused ? "resume" : "pause", expectedRevision: run.revision })} /> : null}
      <Button label="Cancel run…" kind="quiet" styles={styles} disabled={pending} onPress={() => setCancel(captureRunConfirmation(run, { action: "cancel" }))} />
    </View> : null}
    {run.paused ? <Text style={styles.muted}>New admission is paused. Existing execution can continue; pausing does not change its outcome.</Text> : null}
    {run.cancelRequested ? <Text style={styles.warning}>Cancellation requested. An uncertain execution is not proof that the process stopped.</Text> : null}
    {recovery.attempts.length > 0 && run.cancelRequested ? <View style={styles.row}><Button label="Reconcile cancellation…" styles={styles} disabled={pending} hint="Review another termination request for exact owned attempts; this can archive native agents" onPress={() => setCancel(captureRunConfirmation(run, { action: "cancel" }))} /></View> : null}
    {cancel ? <View style={styles.banner}><Text style={styles.warning}>Cancel waiting work and request termination of owned running or uncertain attempts? Native agents may be archived after exact ownership checks. Only verified termination clears uncertainty. External effects cannot be undone.</Text><ConfirmationStatus confirmation={cancel} run={run} styles={styles} /><View style={styles.row}><Button label="Confirm cancellation" kind="danger" styles={styles} disabled={pending || confirmationIsStale(cancel, run)} onPress={() => { const action = confirmedRunAction(cancel, run); setCancel(null); void act(action); }} /><Button label="Keep run / review again" styles={styles} onPress={() => setCancel(null)} /></View></View> : null}
    <Text accessibilityRole="header" style={styles.section}>Steps and mapped instances</Text>
    {run.definition.steps.map((step) => <RunStep key={step.id} step={step} run={run} styles={styles} pending={pending} onAction={act} onOpenAgent={onOpenAgent} />)}
    <Disclosure title="Reservations and frozen configuration" summary={`${run.attempts.length}/${run.definition.budget.maxAttempts} attempts · ${run.reservedTokens} tokens · ${run.reservedCostCents} cents reserved`} styles={styles}>
      <Text style={styles.warning}>Reservation quotas control admission, not billing. Actual usage is not measured here and may be unknown. These are not hard provider billing caps.</Text>
      <Text style={styles.body}>Token quota: {run.reservedTokens}/{run.definition.budget.reservedTokens}. Cost quota: {run.reservedCostCents}/{run.definition.budget.reservedCostCents} cents. Concurrent admission: {run.definition.budget.maxConcurrent}.</Text>
      <Text style={styles.small}>Folder: {run.definition.cwd}. Frozen definition revision: {run.definition.revision}. Run ID: {run.id}.</Text>
      <Text selectable style={styles.code}>{JSON.stringify({ definition: run.definition, inputs: run.inputs, bots: run.bots }, null, 2)}</Text>
    </Disclosure>
    {run.notes.length ? <Disclosure title="Run notes" styles={styles}>{run.notes.map((note, index) => <Text key={index} selectable style={styles.body}>{note}</Text>)}</Disclosure> : null}
  </View>;
}

function RunStep({ step, run, styles, pending, onAction, onOpenAgent }: { step: PipelineStep; run: PipelineRun; styles: Styles; pending: boolean; onAction(action: PipelineRunAction): Promise<void>; onOpenAgent(agentId: string): void }) {
  const [confirm, setConfirm] = useState<RunConfirmation | null>(null);
  const instances = run.instances.filter((instance) => instance.stepId === step.id);
  const affected = new Set([step.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const candidate of run.definition.steps) if (!affected.has(candidate.id) && candidate.needs.some((id) => affected.has(id))) { affected.add(candidate.id); changed = true; }
  }
  const blocked = run.cancelRequested ? "Canceled runs cannot rework" : run.cycle >= run.definition.maxCycles ? "Maximum rework cycles reached" : instances.some((instance) => !["succeeded", "failed", "canceled", "skipped"].includes(instance.state)) ? "This entire step must have ended" : run.instances.some((instance) => affected.has(instance.stepId) && ["running", "unknown"].includes(instance.state)) || run.attempts.some((attempt) => attempt.terminationUnconfirmed && run.instances.some((instance) => instance.id === attempt.instanceId && affected.has(instance.stepId))) ? "Affected execution is active or termination is unconfirmed" : null;
  return <View style={styles.listRow}>
    <Text style={styles.section}>{step.title}</Text><Text style={styles.small}>{step.id} · {step.kind} · {step.condition === "success" ? "requires success" : "requires ended"}{step.mapInput ? ` · mapped over ${step.mapInput}` : ""}</Text>
    {instances.map((instance) => <RunInstance key={instance.id} instance={instance} step={step} run={run} styles={styles} pending={pending} onAction={onAction} onOpenAgent={onOpenAgent} />)}
    <Button label={`Rework ${step.title}…`} kind="quiet" styles={styles} disabled={pending || !!blocked} hint={blocked ?? "Reset every mapped instance and descendant; retain attempt history"} onPress={() => setConfirm(captureRunConfirmation(run, { action: "rework", stepId: step.id }))} />
    {confirm ? <View style={styles.banner}><Text style={styles.warning}>Reset {step.title} and {affected.size - 1} downstream steps? All mapped instances reset, old decisions are invalidated, and attempt history remains. No files or external effects are undone.</Text><ConfirmationStatus confirmation={confirm} run={run} styles={styles} /><View style={styles.row}><Button label="Confirm whole-step rework" kind="danger" styles={styles} disabled={pending || !!blocked || confirmationIsStale(confirm, run)} onPress={() => { const action = confirmedRunAction(confirm, run); setConfirm(null); void onAction(action); }} /><Button label="Keep results / review again" styles={styles} onPress={() => setConfirm(null)} /></View></View> : null}
  </View>;
}

function RunInstance({ instance, step, run, styles, pending, onAction, onOpenAgent }: { instance: PipelineInstance; step: PipelineStep; run: PipelineRun; styles: Styles; pending: boolean; onAction(action: PipelineRunAction): Promise<void>; onOpenAgent(agentId: string): void }) {
  const [retry, setRetry] = useState<RunConfirmation | null>(null);
  const [acknowledge, setAcknowledge] = useState<RunConfirmation | null>(null);
  const [note, setNote] = useState("");
  const attempts = run.attempts.filter((attempt) => attempt.instanceId === instance.id);
  const uncertain = attempts.some((attempt) => attempt.terminationUnconfirmed);
  const nextBotId = step.botIds[Math.min(instance.fallbackIndex + 1, step.botIds.length - 1)];
  const nextBot = nextBotId ? run.bots[nextBotId]?.name ?? nextBotId : null;
  const predecessors = run.definition.steps.filter((candidate) => step.needs.includes(candidate.id)).flatMap((candidate) => run.instances.filter((previous) => previous.stepId === candidate.id));
  const gateBlocked = pending || run.paused || run.cancelRequested || run.state === "unknown";
  return <View style={styles.stack}>
    <View style={styles.row}><Text style={styles.title}>{instance.mapIndex === null ? instance.id : `Item ${instance.mapIndex + 1}: ${instance.item}`}</Text><Badge label={instance.state.replace("_", " ")} styles={styles} /><Text style={styles.small}>generation {instance.generation}</Text></View>
    {instance.note ? <Text selectable style={styles.warning}>{instance.note}</Text> : null}
    {instance.result !== null ? <Field label={step.kind === "agent" ? "Bot report (not independently verified)" : "Recorded result"} styles={styles}><Text selectable style={styles.body}>{instance.result || "(empty output)"}</Text></Field> : null}
    {step.kind === "gate" && instance.state === "needs_input" ? <View style={styles.stack}>
      <Text style={styles.section}>{step.question}</Text>
      <Text style={styles.small}>Inspect these direct predecessor reports before deciding. Success choice: {step.successChoice}. Other choices record a failed gate.</Text>
      {!predecessors.length ? <Text style={styles.muted}>No prerequisite results for this decision.</Text> : predecessors.map((previous) => <View key={previous.id} style={styles.listRow}><Text style={styles.title}>{previous.id}: {previous.state}</Text><Text selectable style={styles.body}>{previous.result ?? "No result recorded"}</Text></View>)}
      <View style={styles.row}>{step.choices.map((choice) => <Button key={choice} label={choice} styles={styles} disabled={gateBlocked} hint={run.paused ? "Resume the run before deciding" : undefined} onPress={() => void onAction({ action: "gate", instanceId: instance.id, choice, expectedRevision: run.revision })} />)}</View>
    </View> : null}
    {instance.state === "failed" && step.kind !== "gate" && !run.cancelRequested ? <>
      <Button label={uncertain ? "Retry blocked: termination unconfirmed" : nextBot ? `Retry with ${nextBot}…` : "Retry script…"} styles={styles} disabled={pending || uncertain} hint={uncertain ? "Acknowledgement does not prove execution stopped; inspect it instead" : "Explicit retry is only available after a confirmed failure"} onPress={() => setRetry(captureRunConfirmation(run, { action: "retry", instanceId: instance.id }))} />
      {retry ? <View style={styles.banner}><Text style={styles.warning}>Start another attempt{nextBot ? ` with ${nextBot}` : " of this trusted script"}? Previous side effects remain, and a new reservation is consumed.</Text><ConfirmationStatus confirmation={retry} run={run} styles={styles} /><View style={styles.row}><Button label="Confirm failed-attempt retry" styles={styles} disabled={pending || uncertain || confirmationIsStale(retry, run)} onPress={() => { const action = confirmedRunAction(retry, run); setRetry(null); void onAction(action); }} /><Button label="Keep failed state / review again" kind="quiet" styles={styles} onPress={() => setRetry(null)} /></View></View> : null}
    </> : null}
    {instance.state === "unknown" ? <View style={styles.stack}>
      <Text style={styles.warning}>Inspect the attempt history and native chat below. Acknowledgement records failure, not success or proof of termination. It does not make replay safe.</Text>
      <Field label="Inspection note (required, 1 to 2000 characters)" styles={styles}><TextInput accessibilityLabel={`Inspection note for ${instance.id}`} style={styles.input} value={note} multiline maxLength={2_000} onChangeText={setNote} /></Field>
      <Button label="Acknowledge unknown as failed…" styles={styles} disabled={pending || !note.trim()} onPress={() => setAcknowledge(captureRunConfirmation(run, { action: "acknowledge", instanceId: instance.id, note: note.trim() }))} />
      {acknowledge ? <View style={styles.banner}><Text style={styles.warning}>Record this inspection note and mark the uncertain attempt failed? No termination or successful result will be claimed.</Text><Text selectable style={styles.body}>{acknowledge.action.note}</Text><ConfirmationStatus confirmation={acknowledge} run={run} styles={styles} /><View style={styles.row}><Button label="Confirm acknowledgement" kind="danger" styles={styles} disabled={pending || confirmationIsStale(acknowledge, run) || acknowledge.action.note !== note.trim()} onPress={() => { const action = confirmedRunAction(acknowledge, run); setAcknowledge(null); void onAction(action); }} /><Button label="Continue inspection / review again" styles={styles} onPress={() => setAcknowledge(null)} /></View></View> : null}
    </View> : null}
    <Disclosure title={`Attempt history: ${instance.id}`} summary={`${attempts.length} exact attempts · ${instance.decisions.length} gate decisions`} styles={styles}>
      {!attempts.length && !instance.decisions.length ? <Text style={styles.muted}>No attempt or decision recorded yet.</Text> : null}
      {attempts.map((attempt) => <View key={attempt.id} style={styles.listRow}>
        <Text style={styles.title}>{attempt.state} · generation {attempt.generation} · {attempt.botId ? run.bots[attempt.botId]?.name ?? attempt.botId : "Trusted script"}</Text>
        <Text selectable style={styles.small}>Attempt: {attempt.id}{"\n"}Agent/process identity: {attempt.agentId}{"\n"}Initial message: {attempt.messageId}{"\n"}Exact turn: {attempt.turnId ?? "unknown / not recorded"}{"\n"}Reserved: {attempt.reservedTokens} tokens, {attempt.reservedCostCents} cents{"\n"}Created: {attempt.createdAt}{"\n"}Started: {attempt.startedAt ?? "not recorded"}{"\n"}Ended: {attempt.endedAt ?? "not confirmed"}</Text>
        {attempt.terminationUnconfirmed ? <Text style={styles.warning}>Termination remains unconfirmed.</Text> : null}
        {attempt.note ? <Text selectable style={styles.warning}>{attempt.note}</Text> : null}{attempt.result !== null ? <Text selectable style={styles.body}>{attempt.result || "(empty output)"}</Text> : null}
        {step.kind === "agent" ? <Button label={`Open exact agent ${attempt.agentId}`} styles={styles} onPress={() => onOpenAgent(attempt.agentId)} /> : null}
      </View>)}
      {instance.decisions.map((decision, index) => <Text key={index} style={styles.body}>Generation {decision.generation}: {decision.choice} at {decision.at}</Text>)}
    </Disclosure>
  </View>;
}
