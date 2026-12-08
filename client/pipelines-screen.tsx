import { SettingsSelect, SettingsSwitch, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import type { PipelineDefinition, PipelineInputs, PipelineRun, PipelineStep } from "../shared/pipelines";
import { Button, Chip, Disclosure, errorText, Field, type Styles } from "./ui";
import { compileInputRows, compileStartInputs, compileStartRequest, inputRows, newPipelineDefinition, newPipelineStep, parseLines, removePipelineStep, reorderSteps, switchStepKind, validateEditorDefinition, type InputRow } from "./pipeline-editor-model";

export type PipelineBotChoice = { id: string; name: string };
export type PipelinesScreenProps = {
  definitions: PipelineDefinition[];
  bots: PipelineBotChoice[];
  onSave(definition: PipelineDefinition, options: { isNew: boolean }): Promise<unknown>;
  onStart(definitionId: string, inputs: PipelineInputs, expectedDefinitionRevision: number): Promise<PipelineRun | string | void>;
  onOpenRun(runId: string): void;
  styles: Styles;
  loading?: boolean;
  error?: string | null;
  onRefresh?(): void;
  onDirtyChange?(dirty: boolean): void;
};

export function PipelinesScreen({ definitions, bots, onSave, onStart, onOpenRun, styles, loading, error, onRefresh, onDirtyChange }: PipelinesScreenProps) {
  const [editing, setEditing] = useState<PipelineDefinition | null>(null);
  const [creating, setCreating] = useState(false);
  const [starting, setStarting] = useState<PipelineDefinition | null>(null);
  return <View style={styles.stack}>
    {error ? <View style={styles.banner}><Text accessibilityRole="alert" style={styles.danger}>{error} Existing drafts are kept.</Text>{onRefresh ? <Button label="Try loading again" styles={styles} onPress={onRefresh} /> : null}</View> : null}
    {editing ? <PipelineEditor definition={editing} isNew={creating} bots={bots} styles={styles} onSave={onSave} onDirtyChange={onDirtyChange} onClose={() => { onDirtyChange?.(false); setEditing(null); }} /> : starting ? <PipelineStart definition={starting} styles={styles} onStart={onStart} onOpenRun={onOpenRun} onDirtyChange={onDirtyChange} onClose={() => { onDirtyChange?.(false); setStarting(null); }} /> : <>
      <View style={styles.spread}><Text accessibilityRole="header" style={styles.heading}>Workflows</Text><Button label="New workflow" kind="primary" styles={styles} onPress={() => { setCreating(true); setEditing(newPipelineDefinition()); }} /></View>
      <Text style={styles.muted}>Reusable steps, explicit decisions, and a separate history for every run.</Text>
      {loading ? <Text accessibilityLiveRegion="polite" style={styles.muted}>Loading workflows…</Text> : null}
      {!loading && !error && !definitions.length ? <View style={styles.emptyState}><Text style={styles.section}>Build your first workflow</Text><Text style={styles.muted}>Add a bot task, a trusted script, or a decision. Connect steps when their results depend on each other.</Text></View> : null}
      <View style={styles.list}>{definitions.map((definition) => <View key={definition.id} style={styles.listRow}>
        <Text style={styles.section}>{definition.name}</Text>{definition.description ? <Text style={styles.muted}>{definition.description}</Text> : null}
        <Text style={styles.small}>{definition.steps.length} {definition.steps.length === 1 ? "step" : "steps"} · {definition.schedule ? definition.active ? "Schedule active" : "Schedule inactive" : "Manual starts"} · revision {definition.revision}</Text>
        <View style={styles.row}><Button label={`Start ${definition.name}`} styles={styles} onPress={() => setStarting(definition)} /><Button label={`Edit ${definition.name}`} kind="quiet" styles={styles} onPress={() => { setCreating(false); setEditing(definition); }} /></View>
      </View>)}</View>
    </>}
  </View>;
}

function InputRows({ rows, onChange, styles, editable = true }: { rows: InputRow[]; onChange(rows: InputRow[]): void; styles: Styles; editable?: boolean }) {
  const update = (index: number, patch: Partial<InputRow>) => onChange(rows.map((row, at) => at === index ? { ...row, ...patch } : row));
  return <View style={styles.stack}>{rows.map((row, index) => <View key={index} style={styles.listRow}>
    {editable ? <Field label="Input name" styles={styles} help="Lowercase letters, numbers, underscores or hyphens; start with a letter."><TextInput accessibilityLabel={`Input ${index + 1} name`} style={styles.input} value={row.name} autoCapitalize="none" onChangeText={(name) => update(index, { name })} /></Field> : <Text style={styles.title}>{row.name}{row.required ? " (required)" : ""}</Text>}
    {editable ? <SettingsSelect label={`Type for input ${index + 1}`} value={row.kind} options={[{ value: "text", label: "Text" }, { value: "list", label: "List of text" }]} onValueChange={(value) => update(index, { kind: value as InputRow["kind"] })} /> : null}
    <Field label={editable ? "Default value" : "Value for this run"} styles={styles} help={row.kind === "list" ? "One item per line, at most 20. Empty lines are preserved as items." : undefined}><TextInput accessibilityLabel={`${row.name || `Input ${index + 1}`} value`} style={styles.input} multiline={row.kind === "list"} value={row.value} onChangeText={(value) => update(index, { value })} /></Field>
    {editable ? <><SettingsSwitch label={`Require input ${index + 1}`} value={row.required} onValueChange={(required) => update(index, { required })} /><Button label={`Remove input ${index + 1}`} kind="quiet" styles={styles} onPress={() => onChange(rows.filter((_, at) => at !== index))} /></> : null}
  </View>)}{editable ? <Button label="Add input" styles={styles} disabled={rows.length >= 20} hint="At most 20 inputs" onPress={() => onChange([...rows, { name: "", kind: "text", value: "", required: false }])} /> : null}</View>;
}

function PipelineEditor({ definition, isNew, bots, styles, onSave, onClose, onDirtyChange }: { definition: PipelineDefinition; isNew: boolean; bots: PipelineBotChoice[]; styles: Styles; onSave: PipelinesScreenProps["onSave"]; onClose(): void; onDirtyChange?: PipelinesScreenProps["onDirtyChange"] }) {
  const [draft, setDraft] = useState(definition);
  const [rows, setRows] = useState(() => inputRows(definition));
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  const update = (patch: Partial<PipelineDefinition>) => { setDraft((current) => ({ ...current, ...patch })); setDirty(true); };
  const updateStep = (index: number, step: PipelineStep) => update({ steps: draft.steps.map((current, at) => at === index ? step : current) });
  let valid: PipelineDefinition | null = null;
  let problem: string | null = null;
  try { valid = validateEditorDefinition({ ...draft, ...compileInputRows(rows) }, bots.map((bot) => bot.id)); } catch (cause) { problem = errorText(cause); }
  const save = async () => {
    if (!valid) return;
    setPending(true); setError(null);
    try { await onSave(valid, { isNew }); onClose(); } catch (cause) { setError(errorText(cause)); } finally { setPending(false); }
  };
  return <View style={styles.stack}>
    <Text accessibilityRole="header" style={styles.heading}>{isNew ? "New workflow" : `Edit ${definition.name}`}</Text>
    <Field label="Name" styles={styles}><TextInput accessibilityLabel="Workflow name" style={styles.input} value={draft.name} maxLength={120} onChangeText={(name) => update({ name })} /></Field>
    <Field label="Working folder" styles={styles} help="Absolute path on this host. Worktrees do not sandbox a bot or script."><TextInput accessibilityLabel="Workflow working folder" style={styles.input} autoCapitalize="none" autoCorrect={false} value={draft.cwd} onChangeText={(cwd) => update({ cwd })} /></Field>
    <Field label="Description" styles={styles}><TextInput accessibilityLabel="Workflow description" style={styles.input} multiline value={draft.description} maxLength={4_000} onChangeText={(description) => update({ description })} /></Field>
    <Disclosure title="Inputs" summary={`${rows.length} named values; lists can fan out a step`} styles={styles} initiallyOpen={rows.length > 0}><InputRows rows={rows} onChange={(next) => { setRows(next); setDirty(true); }} styles={styles} /></Disclosure>
    <Text accessibilityRole="header" style={styles.section}>Steps</Text>
    {!draft.steps.length ? <Text style={styles.muted}>Add a step. Steps without prerequisites can run in parallel within admission limits.</Text> : null}
    {draft.steps.map((step, index) => <Disclosure key={step.id} title={`${index + 1}. ${step.title}`} summary={`${step.kind} · ${step.needs.length ? `after ${step.needs.join(", ")}` : "no prerequisites"}${step.mapInput ? ` · each ${step.mapInput}` : ""}`} styles={styles} initiallyOpen={index === draft.steps.length - 1}>
      <StepEditor step={step} steps={draft.steps} bots={bots} lists={rows.filter((row) => row.kind === "list").map((row) => row.name)} styles={styles} onChange={(next) => updateStep(index, next)} />
      <View style={styles.row}><Button label={`Move ${step.title} up`} styles={styles} disabled={index === 0} onPress={() => update({ steps: reorderSteps(draft.steps, index, -1) })} /><Button label={`Move ${step.title} down`} styles={styles} disabled={index === draft.steps.length - 1} onPress={() => update({ steps: reorderSteps(draft.steps, index, 1) })} /><Button label={`Remove ${step.title}`} kind="quiet" styles={styles} onPress={() => update({ steps: removePipelineStep(draft.steps, step.id) })} /></View>
    </Disclosure>)}
    <Button label="Add step" styles={styles} disabled={draft.steps.length >= 40} hint="At most 40 steps" onPress={() => { let number = draft.steps.length + 1; while (draft.steps.some((step) => step.id === `step_${number}`)) number++; update({ steps: [...draft.steps, newPipelineStep(`step_${number}`)] }); }} />
    <Disclosure title="Schedule" summary={draft.schedule ? draft.active ? "Scheduled starts active" : "Schedule saved, inactive" : "Manual starts only"} styles={styles}>
      <SettingsSelect label="Schedule" value={draft.schedule?.kind ?? "manual"} options={[{ value: "manual", label: "Manual only" }, ...["hourly", "daily", "weekdays", "weekly", "cron"].map((value) => ({ value, label: value === "cron" ? "Custom cron" : value }))]} onValueChange={(kind) => update({ schedule: kind === "manual" ? null : { time: "09:00", day: 1, cron: "0 9 * * 1-5", ...draft.schedule, kind: kind as NonNullable<PipelineDefinition["schedule"]>["kind"] }, active: false })} />
      {draft.schedule ? <>
        <TextField label={draft.schedule.kind === "hourly" ? "Time (00:MM, minute past hour)" : "Time (HH:MM, 24-hour)"} value={draft.schedule.time} styles={styles} onChange={(time) => update({ schedule: { ...draft.schedule!, time } })} />
        {draft.schedule.kind === "weekly" ? <SettingsSelect label="Weekday" value={String(draft.schedule.day)} options={["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((label, index) => ({ label, value: String(index) }))} onValueChange={(day) => update({ schedule: { ...draft.schedule!, day: Number(day) } })} /> : null}
        {draft.schedule.kind === "cron" ? <TextField label="Five-field cron" value={draft.schedule.cron} styles={styles} onChange={(cron) => update({ schedule: { ...draft.schedule!, cron } })} /> : null}
        <TextField label="Timezone (IANA name; blank uses host)" value={draft.schedule.timezone ?? ""} styles={styles} onChange={(timezone) => { const schedule = { ...draft.schedule! }; if (timezone) schedule.timezone = timezone; else delete schedule.timezone; update({ schedule }); }} />
        <SettingsSwitch label="Enable scheduled starts using saved input defaults" value={draft.active} onValueChange={(active) => update({ active })} />
      </> : null}
    </Disclosure>
    <Disclosure title="Admission limits and rework" summary="Reserved quotas, concurrency, attempts, and maximum reset cycles" styles={styles}>
      <Text style={styles.warning}>Reservations control admission, not provider billing. Actual usage may be unknown and can exceed estimates. These are not hard billing caps.</Text>
      {([['maxConcurrent', 'Concurrent attempts', 8], ['maxAttempts', 'Total attempts', 200], ['reservedTokens', 'Reserved token quota', 10_000_000], ['reservedCostCents', 'Reserved cost quota (cents)', 1_000_000]] as const).map(([key, label, max]) => <NumberField key={key} label={label} value={draft.budget[key]} max={max} styles={styles} onChange={(value) => update({ budget: { ...draft.budget, [key]: value } })} />)}
      <NumberField label="Maximum rework cycles" value={draft.maxCycles} max={10} styles={styles} onChange={(maxCycles) => update({ maxCycles })} />
    </Disclosure>
    {problem ? <Text accessibilityRole="alert" style={styles.warning}>{problem}</Text> : null}{error ? <Text accessibilityRole="alert" style={styles.danger}>{error} Your draft is kept. Reload the saved definition separately if its revision changed.</Text> : null}
    <View style={styles.row}><Button label={pending ? "Saving…" : "Save workflow"} kind="primary" styles={styles} disabled={pending || !valid} hint={problem ?? undefined} onPress={() => void save()} /><Button label="Close editor" kind="quiet" styles={styles} disabled={pending} onPress={() => dirty ? setDiscard(true) : onClose()} /></View>
    {discard ? <View style={styles.banner}><Text style={styles.warning}>Discard unsaved workflow changes?</Text><View style={styles.row}><Button label="Discard changes" kind="danger" styles={styles} onPress={onClose} /><Button label="Keep editing" styles={styles} onPress={() => setDiscard(false)} /></View></View> : null}
  </View>;
}

function TextField({ label, value, onChange, styles, multiline = false }: { label: string; value: string; onChange(value: string): void; styles: Styles; multiline?: boolean }) {
  return <Field label={label} styles={styles}><TextInput accessibilityLabel={label} style={styles.input} autoCapitalize="none" autoCorrect={false} value={value} multiline={multiline} onChangeText={onChange} /></Field>;
}
function NumberField({ label, value, max, onChange, styles }: { label: string; value: number; max: number; onChange(value: number): void; styles: Styles }) {
  return <Field label={label} styles={styles} help={`Whole number from 1 to ${max.toLocaleString()}.`}><TextInput accessibilityLabel={label} style={styles.input} value={Number.isNaN(value) ? "" : String(value)} keyboardType="number-pad" onChangeText={(text) => onChange(text === "" ? NaN : Number(text))} /></Field>;
}

function StepEditor({ step, steps, lists, bots, styles, onChange }: { step: PipelineStep; steps: PipelineStep[]; lists: string[]; bots: PipelineBotChoice[]; styles: Styles; onChange(step: PipelineStep): void }) {
  const update = (patch: Partial<PipelineStep>) => onChange({ ...step, ...patch });
  const [args, setArgs] = useState(step.args.join("\n"));
  const [choices, setChoices] = useState(step.choices.join("\n"));
  return <View style={styles.stack}>
    <Text style={styles.small}>Step ID: {step.id}</Text>
    <TextField label="Step title" value={step.title} onChange={(title) => update({ title })} styles={styles} />
    <SettingsSelect label="Step kind" value={step.kind} options={[{ value: "agent", label: "Bot task" }, { value: "script", label: "Trusted script" }, { value: "gate", label: "Owner decision" }]} onValueChange={(kind) => { const next = switchStepKind(step, kind as PipelineStep["kind"]); setArgs(next.args.join("\n")); setChoices(next.choices.join("\n")); onChange(next); }} />
    <Disclosure title="Prerequisites and fan-out" summary={`${step.needs.length} prerequisites · ${step.condition}${step.mapInput ? ` · each ${step.mapInput}` : " · one instance"}`} styles={styles}>
    <Field label="Prerequisites" styles={styles} help="Select steps whose current results this step needs. All mapped instances must finish; unknown execution never counts as ended."><View style={styles.row}>{steps.filter((other) => other.id !== step.id).map((other) => <Chip key={other.id} label={other.title} on={step.needs.includes(other.id)} styles={styles} onPress={() => update({ needs: step.needs.includes(other.id) ? step.needs.filter((id) => id !== other.id) : [...step.needs, other.id] })} />)}</View></Field>
    <SettingsSelect label="Prerequisite outcome" value={step.condition} options={[{ value: "success", label: "Every prerequisite succeeded" }, { value: "ended", label: "Every prerequisite ended, even if failed or skipped" }]} onValueChange={(condition) => update({ condition: condition as PipelineStep["condition"] })} />
    <SettingsSelect label="Fan out" value={step.mapInput ?? ""} options={[{ value: "", label: "One instance" }, ...[...new Set([...lists, ...(step.mapInput ? [step.mapInput] : [])])].map((value) => ({ value, label: `One instance per ${value} item` }))]} onValueChange={(mapInput) => update({ mapInput: mapInput || null })} />
    </Disclosure>
    {step.kind === "agent" ? <>
      <TextField label="Task for this bot" value={step.task} onChange={(task) => update({ task })} styles={styles} multiline />
      <Text style={styles.small}>Inputs and predecessor reports arrive as data, without text substitution. Provider permissions still apply.</Text>
      <SettingsSelect label="Primary bot" value={step.botIds[0] ?? ""} options={[{ value: "", label: "Choose bot" }, ...bots.map((bot) => ({ value: bot.id, label: bot.name })), ...step.botIds.filter((id) => !bots.some((bot) => bot.id === id)).map((id) => ({ value: id, label: `${id} (unavailable)` }))]} onValueChange={(id) => update({ botIds: id ? [id, ...step.botIds.slice(1).filter((value) => value !== id)] : [] })} />
      <Disclosure title="Fallback bots and worktree" summary={`${Math.max(0, step.botIds.length - 1)} ordered fallbacks · worktree ${step.worktree ? "on" : "off"}`} styles={styles}>
      {step.botIds.slice(1).map((id, index) => <View key={id} style={styles.row}><Text style={styles.body}>{index + 1}. {bots.find((bot) => bot.id === id)?.name ?? `${id} (unavailable)`}</Text><Button label={`Move fallback ${index + 1} up`} styles={styles} disabled={index === 0} onPress={() => update({ botIds: [step.botIds[0], ...reorderSteps(step.botIds.slice(1), index, -1)] })} /><Button label={`Move fallback ${index + 1} down`} styles={styles} disabled={index === step.botIds.length - 2} onPress={() => update({ botIds: [step.botIds[0], ...reorderSteps(step.botIds.slice(1), index, 1)] })} /><Button label={`Remove fallback ${index + 1}`} kind="quiet" styles={styles} onPress={() => update({ botIds: step.botIds.filter((value) => value !== id) })} /></View>)}
      <SettingsSelect label="Add ordered fallback bot" value="" options={[{ value: "", label: "Choose fallback (optional)" }, ...bots.filter((bot) => !step.botIds.includes(bot.id)).map((bot) => ({ value: bot.id, label: bot.name }))]} onValueChange={(id) => { if (id && step.botIds.length && step.botIds.length < 8) update({ botIds: [...step.botIds, id] }); }} />
      <Text style={styles.small}>Up to seven fallback bots. A confirmed failed attempt requires your explicit retry before the next bot is used. Unknown attempts cannot retry.</Text>
      <SettingsSwitch label="Use a fresh worktree for each writable attempt" value={step.worktree} onValueChange={(worktree) => update({ worktree })} />
      <Text style={styles.small}>Without a worktree, only Claude read-only plan mode is supported; saved permission-relaxing options are not inherited. Other providers require a worktree. Worktrees do not provide a sandbox.</Text>
      </Disclosure>
    </> : step.kind === "script" ? <>
      <TextField label="Absolute executable path" value={step.executable ?? ""} onChange={(executable) => update({ executable: executable || null, scriptAllowed: false })} styles={styles} />
      <TextField label="Arguments (one per line)" value={args} onChange={(value) => { setArgs(value); update({ args: parseLines(value), scriptAllowed: false }); }} styles={styles} multiline />
      <Text style={styles.warning}>Trusted scripts run with this host user's authority, not in a sandbox. No shell interpolation is used. Inputs and previous results are JSON on stdin, never arguments.</Text>
      <Text style={styles.small}>Scripts require a macOS or Linux host with process-group support. Descendant cleanup that cannot be confirmed remains unknown.</Text>
      <SettingsSwitch label="I authorize this executable and these arguments" value={step.scriptAllowed} onValueChange={(scriptAllowed) => update({ scriptAllowed })} />
    </> : <>
      <TextField label="Decision question" value={step.question} onChange={(question) => update({ question })} styles={styles} multiline />
      <TextField label="Choices (one per line, 2 to 10)" value={choices} onChange={(value) => { setChoices(value); update({ choices: parseLines(value) }); }} styles={styles} multiline />
      <SettingsSelect label="Choice that means success" value={step.successChoice ?? ""} options={[{ value: "", label: "Choose successful outcome" }, ...step.choices.map((value) => ({ value, label: value }))]} onValueChange={(successChoice) => update({ successChoice: successChoice || null })} />
      <Text style={styles.small}>Other choices fail the gate. Only you can decide, after inspecting predecessor results.</Text>
    </>}
    <Disclosure title="Attempt limits" summary={`${step.timeoutSeconds} seconds · ${step.reserveTokens} tokens · ${step.reserveCostCents} cents reserved`} styles={styles}>
      <NumberField label="Timeout (seconds)" value={step.timeoutSeconds} max={3_600} onChange={(timeoutSeconds) => update({ timeoutSeconds })} styles={styles} />
      <NumberField label="Token estimate per attempt" value={step.reserveTokens} max={10_000_000} onChange={(reserveTokens) => update({ reserveTokens })} styles={styles} />
      <NumberField label="Cost estimate per attempt (cents)" value={step.reserveCostCents} max={1_000_000} onChange={(reserveCostCents) => update({ reserveCostCents })} styles={styles} />
    </Disclosure>
  </View>;
}

function PipelineStart({ definition, styles, onStart, onOpenRun, onClose, onDirtyChange }: { definition: PipelineDefinition; styles: Styles; onStart: PipelinesScreenProps["onStart"]; onOpenRun(runId: string): void; onClose(): void; onDirtyChange?: PipelinesScreenProps["onDirtyChange"] }) {
  const [rows, setRows] = useState(() => inputRows(definition));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discard, setDiscard] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  let inputs: PipelineInputs | null = null;
  let problem: string | null = null;
  try { inputs = compileStartInputs(definition, compileInputRows(rows).inputs); } catch (cause) { problem = errorText(cause); }
  const start = async () => {
    if (!inputs) return;
    setPending(true); setError(null);
    try { const request = compileStartRequest(definition, inputs); const run = await onStart(request.definitionId, request.inputs, request.expectedDefinitionRevision); if (run) onOpenRun(typeof run === "string" ? run : run.id); onClose(); } catch (cause) { setError(errorText(cause)); } finally { setPending(false); }
  };
  return <View style={styles.stack}><Text style={styles.heading}>Start {definition.name}</Text><Text style={styles.muted}>Reviewing workflow revision {definition.revision}. Defaults are prefilled. Changes apply only to this run; the saved workflow is unchanged. If this definition changes, close and reopen this form to review the new revision.</Text>
    <InputRows rows={rows} editable={false} styles={styles} onChange={(next) => { setRows(next); setDirty(true); }} />
    <Text style={styles.warning}>Admission reserves estimates, not a hard billing cap. Trusted scripts have this host user's authority.</Text>
    {problem ? <Text accessibilityRole="alert" style={styles.warning}>{problem}</Text> : null}{error ? <Text accessibilityRole="alert" style={styles.danger}>{error}</Text> : null}
    <View style={styles.row}><Button label={pending ? "Starting…" : "Start run"} kind="primary" styles={styles} disabled={pending || !inputs} hint={problem ?? undefined} onPress={() => void start()} /><Button label="Back to workflows" kind="quiet" styles={styles} disabled={pending} onPress={() => dirty ? setDiscard(true) : onClose()} /></View>
    {discard ? <View style={styles.banner}><Text style={styles.warning}>Discard run input changes?</Text><View style={styles.row}><Button label="Discard input changes" kind="danger" styles={styles} onPress={onClose} /><Button label="Keep inputs" styles={styles} onPress={() => setDiscard(false)} /></View></View> : null}
  </View>;
}
