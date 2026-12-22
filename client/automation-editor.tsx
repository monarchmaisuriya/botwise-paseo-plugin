import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { automationActionRpc, automationSaveRpc, automationWebhookRpc, homeRpc, listProvidersRpc, providerControlsRpc, type AutomationView } from "../shared/bots";
import { isOpen } from "../shared/items";
import { copyText, SettingsSelect, SettingsSwitch, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { compileRecurrence, defaultRecurrence, parseRecurrence, recurrenceError, RECURRENCE_DAYS, RECURRENCE_MONTHS, summarizeRecurrence, type Recurrence, type RecurrenceKind } from "../shared/automation-recurrence";
import { Button, Chip, errorText, Field, Tip, type Styles } from "./ui";

const KINDS: Array<{ id: RecurrenceKind; label: string }> = [
  { id: "interval", label: "Every N minutes" },
  { id: "hourly", label: "Hourly" },
  { id: "daily", label: "Daily" },
  { id: "weekdays", label: "Weekdays" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
  { id: "yearly", label: "Yearly" },
  { id: "cron", label: "Custom cron" },
];

// A saved automation's webhook URL: anything on this computer that knows it can start a run.
function WebhookField({ botId, id, styles }: { botId: string; id: string; styles: Styles }) {
  const call = useRpc(automationWebhookRpc);
  const toast = useToast();
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const current = useQuery({ queryKey: ["bots", "webhook", botId, id], queryFn: () => call({ botId, id, action: "get" }) });
  const shown = url === undefined ? current.data?.url ?? null : url;
  const change = useMutation({ mutationFn: (action: "create" | "remove") => call({ botId, id, action }), onSuccess: (data) => setUrl(data.url) });
  return (
    <Field label="Webhook" styles={styles} help="POST to this address from a script or tool on this computer to start a run. The request body reaches the bot as data, at most 256 KB and 10 calls a minute. The address is the password: keep it private, and use New address if it leaks.">
      {current.error ? <Text accessibilityRole="alert" style={styles.danger}>Could not read the webhook: {errorText(current.error)}</Text> : null}
      {shown ? <Text selectable style={styles.code}>{shown}</Text> : <Text style={styles.small}>No webhook. Runs start only on the schedule above or with Run now.</Text>}
      <View style={styles.row}>
        {shown ? <>
          <Button kind="secondary" size="small" label="Copy" icon="Copy" styles={styles} onPress={() => void copyText(shown).then(() => toast.show("Webhook address copied", { variant: "success" }), (error: unknown) => toast.show(`Couldn't copy: ${errorText(error)}`, { variant: "error" }))} />
          <Button kind="quiet" size="small" label="New address" tooltip="The old address stops working" disabled={change.isPending} styles={styles} onPress={() => change.mutate("create")} />
          <Button kind="quiet" size="small" label="Remove webhook" disabled={change.isPending} styles={styles} onPress={() => change.mutate("remove")} />
        </> : <Button kind="secondary" size="small" label={change.isPending ? "Creating…" : "Create webhook"} disabled={change.isPending || current.isPending} styles={styles} onPress={() => change.mutate("create")} />}
      </View>
      {change.error ? <Text style={styles.danger}>{errorText(change.error)}</Text> : null}
    </Field>
  );
}

export function AutomationEditor({ botId, automation, styles, onDone }: { botId: string; automation: AutomationView | null; styles: Styles; onDone(): void }) {
  const save = useRpc(automationSaveRpc);
  const act = useRpc(automationActionRpc);
  const queryClient = useQueryClient();
  const [name, setName] = useState(automation?.name ?? "");
  const [prompt, setPrompt] = useState(automation?.prompt ?? "");
  const [recurrence, setRecurrence] = useState<Recurrence>(() => automation ? parseRecurrence(automation.schedule) : defaultRecurrence());
  const [recurrenceDrafts, setRecurrenceDrafts] = useState<Partial<Record<RecurrenceKind, Recurrence>>>(() => automation?.schedule.kind === "cron" ? { cron: { ...defaultRecurrence("cron"), cron: automation.schedule.cron } } : {});
  const selectRecurrence = (kind: RecurrenceKind) => {
    if (kind === recurrence.kind) return;
    setRecurrenceDrafts({ ...recurrenceDrafts, [recurrence.kind]: recurrence });
    setRecurrence(recurrenceDrafts[kind] ?? defaultRecurrence(kind));
  };
  const [runIn, setRunIn] = useState(automation?.runIn ?? "home");
  const [overlapPolicy, setOverlapPolicy] = useState(automation?.overlapPolicy ?? "allow");
  const [after, setAfter] = useState<string[]>(automation?.after ?? []);
  const [folder, setFolder] = useState(automation?.folder ?? "");
  const [item, setItem] = useState<number | null>(automation?.item ?? null);
  const readHome = useRpc(homeRpc);
  const choices = useQuery({ queryKey: ["bots", "run-after-options", botId], queryFn: () => readHome({ botId }) });
  const [timezone, setTimezone] = useState(automation?.schedule.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [runtime, setRuntime] = useState(automation?.runtime ?? null);
  const providerList = useRpc(listProvidersRpc);
  const providers = useQuery({ queryKey: ["bots", "providers"], queryFn: () => providerList({}) });
  const selectedProvider = providers.data?.providers.find((row) => row.id === runtime?.provider);
  const selectedModel = selectedProvider?.models.find((row) => row.id === runtime?.model);
  const listControls = useRpc(providerControlsRpc);
  const controls = useQuery({ queryKey: ["bots", "automation-controls", runtime?.provider, runtime?.model, runtime?.modeId, runtime?.thinkingOptionId], queryFn: () => listControls({ provider: runtime!.provider, model: runtime!.model, modeId: runtime!.modeId, thinkingOptionId: runtime!.thinkingOptionId, cwd: "." }), enabled: runIn !== "home" && runtime !== null });
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Opens by itself when any setting inside it is not its default, so a saved choice is never hidden.
  const [moreOpen, setMoreOpen] = useState(() => Boolean(automation && (automation.folder || automation.item != null || automation.after?.length || (automation.overlapPolicy ?? "allow") !== "allow" || automation.runtime)));
  // A live webhook is read separately (the same query WebhookField uses), and opens the section once it is known.
  const readWebhook = useRpc(automationWebhookRpc);
  const webhook = useQuery({ queryKey: ["bots", "webhook", botId, automation?.id], queryFn: () => readWebhook({ botId, id: automation!.id, action: "get" }), enabled: Boolean(automation) });
  useEffect(() => { if (webhook.data?.url) setMoreOpen(true); }, [webhook.data?.url]);
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ["bots"] });
    onDone();
  };
  const submit = useMutation({ mutationFn: () => save({ botId, ...(automation ? { id: automation.id } : {}), name, prompt, schedule: { ...compileRecurrence(recurrence), timezone }, runIn, overlapPolicy, after, folder: runIn !== "home" && folder.trim() ? folder.trim() : null, runtime: runIn !== "home" ? runtime : null, item, active: automation?.active ?? true }), onSuccess: done });
  const remove = useMutation({ mutationFn: () => act({ botId, id: automation!.id, action: "delete" }), onSuccess: done });
  const scheduleError = recurrenceError(recurrence);
  const missing = !name.trim() ? "Add a name." : !prompt.trim() ? "Say what it should do." : scheduleError;

  return (
    <View style={[styles.panel, { marginVertical: 8, gap: 14 }]}>
      <Text style={styles.section}>{automation ? "Edit automation" : "New automation"}</Text>
      <Field label="Name" styles={styles}>
        <TextInput accessibilityLabel="Automation name" style={styles.input} value={name} onChangeText={setName} placeholder="Morning bug digest" maxLength={120} />
      </Field>
      <Field label="What it does" styles={styles} help="What the bot is told at each run.">
        <TextInput accessibilityLabel="What the automation does" style={[styles.input, { minHeight: 72, textAlignVertical: "top" }]} multiline value={prompt} onChangeText={setPrompt} placeholder="Summarize what changed in acme/web and what needs my review." />
      </Field>
      <Field label="When" styles={styles} help={after.length ? "Clock trigger is inactive while Run after is selected. These settings are kept as the fallback." : "Times follow the timezone saved below, including daylight-saving changes."}>
        <View pointerEvents={after.length ? "none" : "auto"} accessibilityElementsHidden={after.length > 0} importantForAccessibility={after.length ? "no-hide-descendants" : "auto"} style={{ opacity: after.length ? 0.45 : 1, gap: 8 }}>
        <View accessibilityRole="radiogroup" style={styles.row}>
          {KINDS.map((kind) => (
            <Chip key={kind.id} label={kind.label} on={recurrence.kind === kind.id} styles={styles} onPress={() => selectRecurrence(kind.id)} />
          ))}
        </View>
        <Text style={styles.small}>New presets start at 09:00; hourly starts every hour at minute 0. Switching back restores your edits, including custom cron.</Text>
        {recurrence.kind === "interval" ? <Field label="Every (minutes)" styles={styles} help="5 to 1440 minutes, counted from the last run rather than the clock.">
          <TextInput accessibilityLabel="Every how many minutes" style={[styles.input, { width: 90 }]} value={recurrence.everyMinutes} onChangeText={(everyMinutes) => setRecurrence({ ...recurrence, everyMinutes })} keyboardType="number-pad" />
        </Field> : recurrence.kind === "cron" ? <Field label="Cron expression" styles={styles} help="Five fields: minute (0-59), hour (0-23), day of month (1-31), month (1-12), weekday (0-7; Sunday is 0 or 7). Use * for any value, commas for lists, hyphens for ranges, and / for steps. Example: 0 9 * * 1-5 runs weekdays at 09:00. Full validation happens when saved.">
          <TextInput accessibilityLabel="Cron schedule" style={styles.input} value={recurrence.cron} onChangeText={(cron) => setRecurrence({ ...recurrence, cron })} placeholder="0 9 * * 1-5" autoCapitalize="none" autoCorrect={false} />
        </Field> : recurrence.kind === "hourly" ? <>
          <Field label="Every (hours)" styles={styles} help="1 to 23 hours. Clock hours start at midnight each day, not from the last run. With 5 hours, runs are at 00, 05, 10, 15, and 20; the overnight gap is 4 hours.">
            <TextInput accessibilityLabel="Every how many hours" style={[styles.input, { width: 90 }]} value={recurrence.everyHours} onChangeText={(everyHours) => setRecurrence({ ...recurrence, everyHours })} keyboardType="number-pad" />
          </Field>
          <Field label="At minute" styles={styles} help="0 to 59 minutes past each selected hour.">
            <TextInput accessibilityLabel="Minute past the hour" style={[styles.input, { width: 90 }]} value={recurrence.minute} onChangeText={(minute) => setRecurrence({ ...recurrence, minute })} keyboardType="number-pad" />
          </Field>
        </> : <>
          {recurrence.kind === "weekly" ? <Field label="Days" styles={styles} help="Select one or more days.">
            <View style={styles.row}>
              {RECURRENCE_DAYS.map((day, index) => <Chip key={day} label={day} on={recurrence.weekdays.includes(index)} styles={styles} onPress={() => setRecurrence({ ...recurrence, weekdays: recurrence.weekdays.includes(index) ? recurrence.weekdays.filter((value) => value !== index) : [...recurrence.weekdays, index] })} />)}
            </View>
          </Field> : null}
          {recurrence.kind === "yearly" ? <SettingsSelect label="Month" value={recurrence.month} options={RECURRENCE_MONTHS.map((month, index) => ({ value: String(index + 1), label: month }))} onValueChange={(month) => setRecurrence({ ...recurrence, month })} /> : null}
          {recurrence.kind === "monthly" || recurrence.kind === "yearly" ? <Field label="Day of month" styles={styles} help={recurrence.kind === "monthly" ? "1 to 31. Months without this day are skipped, not moved to the last day." : "Choose a date in the selected month. February 29 skips non-leap years."}>
            <TextInput accessibilityLabel="Day of month" style={[styles.input, { width: 90 }]} value={recurrence.monthDay} onChangeText={(monthDay) => setRecurrence({ ...recurrence, monthDay })} keyboardType="number-pad" />
          </Field> : null}
          <Field label="At time" styles={styles} help="24-hour time, from 00:00 to 23:59.">
            <TextInput accessibilityLabel="Time" style={[styles.input, { width: 100 }]} value={recurrence.time} onChangeText={(time) => setRecurrence({ ...recurrence, time })} placeholder="09:00" autoCapitalize="none" />
          </Field>
        </>}
        {scheduleError ? <Text accessibilityRole="alert" style={styles.danger}>{scheduleError}</Text> : <Text style={styles.body}>{summarizeRecurrence(recurrence)} Times use the timezone below.</Text>}
        </View>
      </Field>
      <Field label="Timezone" styles={styles} help="IANA timezone, for example Asia/Kolkata or America/New_York.">
        <TextInput accessibilityLabel="Automation timezone" style={styles.input} value={timezone} onChangeText={setTimezone} autoCapitalize="none" placeholder="Asia/Kolkata" />
      </Field>
      <Field label="Runs in" styles={styles}>
        <View accessibilityRole="radiogroup" style={styles.row}>
          <Chip label="Home Chat" on={runIn === "home"} styles={styles} onPress={() => setRunIn("home")} />
          <Chip label="Its own workspace" on={runIn === "workspace"} styles={styles} onPress={() => setRunIn("workspace")} />
          <Chip label="In the background" on={runIn === "background"} styles={styles} onPress={() => setRunIn("background")} />
        </View>
      </Field>
      {runIn === "background" ? <Text style={styles.small}>A fresh agent each run, hidden from the workspace list. Its final report is posted to Home Chat and starts a reply there.</Text> : null}
      {runIn === "workspace" ? <Text style={styles.small}>Each run opens as a new tab in this automation's own workspace, reached from the Bots sidebar. No report is sent to Home Chat.</Text> : null}
      {runIn === "home" ? <Text style={styles.small}>Uses the Home Chat's model and permissions. Delivery is tracked, not task completion.</Text> : null}
      <Tip styles={styles} accessibilityRole="button" accessibilityLabel="More options" accessibilityState={{ expanded: moreOpen }} onPress={() => setMoreOpen(!moreOpen)} style={{ paddingVertical: 6, alignSelf: "flex-start" }}>
        <Text style={styles.link}>{moreOpen ? "Fewer options" : "More options"}</Text>
      </Tip>
      {moreOpen ? <View style={{ gap: 14 }}>
      {runIn !== "home" ? <Field label="Folder" styles={styles} help="Optional subfolder of this bot's working folder where the run starts, for example jobs/research.">
        <TextInput accessibilityLabel="Automation folder" style={styles.input} value={folder} onChangeText={setFolder} maxLength={200} autoCapitalize="none" autoCorrect={false} placeholder="Use bot working folder" />
        <Text style={styles.small}>Details: it must already exist and stay inside the bot's folder, including symlinks. Set the provider's own rules there yourself; this is not a sandbox.</Text>
      </Field> : null}
      {runIn === "background" ? <Field label="Works on item" styles={styles} help="The report posted to Home Chat names this item, so the bot can update it.">
        <SettingsSelect label="Item" value={item === null ? "none" : String(item)} options={[{ value: "none", label: "No item" }, ...(choices.data?.items ?? []).filter((row) => isOpen(row.status) || row.number === item).map((row) => ({ value: String(row.number), label: `#${row.number} ${row.title}` }))]} onValueChange={(value) => setItem(value === "none" ? null : Number(value))} />
      </Field> : null}
      {automation ? <WebhookField botId={botId} id={automation.id} styles={styles} /> : null}
      <Field label="Run after" styles={styles} help="Starts once after every selected automation's scheduled run has ended, success or not.">
        <Text style={styles.small}>Details: manual runs do not trigger it, and an unknown run blocks the chain. While it is set, the clock schedule is only a saved fallback.</Text>
        {choices.isPending ? <Text style={styles.small}>Loading this bot's automations…</Text> : null}
        {choices.error ? <Text accessibilityRole="alert" style={styles.danger}>Could not load automations: {errorText(choices.error)}. Existing selections are kept.</Text> : null}
        <View style={styles.row}>
          {(choices.data?.automations ?? []).filter((row) => row.id !== automation?.id).map((row) => <Chip key={row.id} label={`${row.name}${row.runIn === "home" ? " (Home delivery only)" : ""}`} on={after.includes(row.id)} styles={styles} onPress={() => setAfter((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : row.runIn !== "home" && current.length < 5 ? [...current, row.id] : current)} />)}
        </View>
        {after.length ? <Button kind="quiet" label="Use clock schedule instead" styles={styles} onPress={() => setAfter([])} /> : <Text style={styles.small}>No dependencies selected. This automation follows its clock schedule.</Text>}
        {after.length >= 5 ? <Text style={styles.small}>Five prerequisites selected, the maximum. Deselect one to choose another.</Text> : null}
        {!choices.isPending && !choices.error && !(choices.data?.automations ?? []).some((row) => row.id !== automation?.id && row.runIn !== "home") ? <Text style={styles.small}>Create another non-Home automation for this bot to use Run after.</Text> : null}
      </Field>
      <Field label="Overlapping runs" styles={styles} help="Allow is the default. Skip refuses another attempt while this automation has active or unknown execution. Every bot has a hard limit of 20 active or unknown runs.">
        <View accessibilityRole="radiogroup" style={styles.row}>
          <Chip label="Allow" on={overlapPolicy === "allow"} styles={styles} onPress={() => setOverlapPolicy("allow")} />
          <Chip label="Skip while active or unknown" on={overlapPolicy === "skip"} styles={styles} onPress={() => setOverlapPolicy("skip")} />
        </View>
      </Field>
      {runIn === "home" ? null : <View style={{ gap: 8 }}>
        <SettingsSelect label="Provider" value={runtime?.provider ?? ""} options={[{ value: "", label: "Same as bot" }, ...(providers.data?.providers.filter((row) => row.supported).map((row) => ({ value: row.id, label: row.label })) ?? [])]} onValueChange={(value) => { const provider = providers.data?.providers.find((row) => row.id === value); setRuntime(provider?.defaultModel ? { provider: value, model: provider.defaultModel, modeId: null, thinkingOptionId: null, providerOptions: {} } : null); }} />
        {runtime && selectedProvider ? <>
          <SettingsSelect label="Model" value={runtime.model} options={selectedProvider.models.map((row) => ({ value: row.id, label: row.label }))} onValueChange={(model) => setRuntime({ ...runtime, model, thinkingOptionId: null })} />
          <SettingsSelect label="Permissions" value={runtime.modeId ?? ""} options={[{ value: "", label: "Provider default" }, ...selectedProvider.modes.map((row) => ({ value: row.id, label: row.label }))]} onValueChange={(modeId) => setRuntime({ ...runtime, modeId: modeId || null })} />
          {selectedModel?.thinkingOptions.length ? <SettingsSelect label="Thinking level" value={runtime.thinkingOptionId ?? ""} options={[{ value: "", label: "Provider default" }, ...selectedModel.thinkingOptions.map((row) => ({ value: row.id, label: row.label }))]} onValueChange={(thinkingOptionId) => setRuntime({ ...runtime, thinkingOptionId: thinkingOptionId || null })} /> : null}
          {controls.data?.controls.map((control) => control.type === "toggle" ? <SettingsSwitch key={control.key} label={control.label} value={runtime.providerOptions[control.key] === true} onValueChange={(value) => setRuntime({ ...runtime, providerOptions: { ...runtime.providerOptions, [control.key]: value } })} /> : <SettingsSelect key={control.key} label={control.label} value={typeof runtime.providerOptions[control.key] === "string" ? runtime.providerOptions[control.key] as string : ""} options={[{ value: "", label: "Provider default" }, ...control.choices]} onValueChange={(value) => { const providerOptions = { ...runtime.providerOptions }; if (value) providerOptions[control.key] = value; else delete providerOptions[control.key]; setRuntime({ ...runtime, providerOptions }); }} />)}
          {controls.error ? <Text style={styles.danger}>Could not load provider controls: {errorText(controls.error)}</Text> : null}
        </> : null}
      </View>}
      </View> : null}
      {submit.error ? <Text style={styles.danger}>{errorText(submit.error)}</Text> : null}
      {remove.error ? <Text style={styles.danger}>{errorText(remove.error)}</Text> : null}
      <View style={styles.spread}>
        <View style={styles.row}>
          <Button kind="primary" label={submit.isPending ? "Saving…" : automation ? "Save" : "Create"} disabled={submit.isPending || missing !== null} hint={missing ?? undefined} styles={styles} onPress={() => submit.mutate()} />
          <Button kind="quiet" label="Cancel" styles={styles} onPress={onDone} />
          {missing ? <Text style={styles.small}>{missing}</Text> : null}
        </View>
        {automation ? (
          confirmDelete ? (
            <View style={styles.row}>
              <Button kind="danger" label={remove.isPending ? "Deleting…" : "Delete"} disabled={remove.isPending} styles={styles} onPress={() => remove.mutate()} />
              <Button kind="quiet" label="Keep" styles={styles} onPress={() => setConfirmDelete(false)} />
            </View>
          ) : (
            <Button kind="quiet" label="Delete…" styles={styles} onPress={() => setConfirmDelete(true)} />
          )
        ) : null}
      </View>
    </View>
  );
}
