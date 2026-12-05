import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { automationActionRpc, automationSaveRpc, listProvidersRpc, providerControlsRpc, type AutomationView } from "../shared/bots";
import { SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import type { Schedule } from "../shared/items";
import { Button, Chip, errorText, Field, type Styles } from "./ui";

const KINDS: Array<{ id: Schedule["kind"]; label: string }> = [
  { id: "hourly", label: "Hourly" },
  { id: "daily", label: "Daily" },
  { id: "weekdays", label: "Weekdays" },
  { id: "weekly", label: "Weekly" },
  { id: "cron", label: "Cron" },
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function AutomationEditor({ botId, automation, styles, onDone }: { botId: string; automation: AutomationView | null; styles: Styles; onDone(): void }) {
  const save = useRpc(automationSaveRpc);
  const act = useRpc(automationActionRpc);
  const queryClient = useQueryClient();
  const [name, setName] = useState(automation?.name ?? "");
  const [prompt, setPrompt] = useState(automation?.prompt ?? "");
  const [schedule, setSchedule] = useState<Schedule>(automation?.schedule ?? { kind: "weekdays", time: "09:00", day: 1, cron: "0 9 * * 1-5" });
  const [runIn, setRunIn] = useState(automation?.runIn ?? "home");
  const [overlapPolicy, setOverlapPolicy] = useState(automation?.overlapPolicy ?? "allow");
  const [timezone, setTimezone] = useState(automation?.schedule.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [runtime, setRuntime] = useState(automation?.runtime ?? null);
  const providerList = useRpc(listProvidersRpc);
  const providers = useQuery({ queryKey: ["bots", "providers"], queryFn: () => providerList({}) });
  const selectedProvider = providers.data?.providers.find((row) => row.id === runtime?.provider);
  const selectedModel = selectedProvider?.models.find((row) => row.id === runtime?.model);
  const listControls = useRpc(providerControlsRpc);
  const controls = useQuery({ queryKey: ["bots", "automation-controls", runtime?.provider, runtime?.model, runtime?.modeId, runtime?.thinkingOptionId], queryFn: () => listControls({ provider: runtime!.provider, model: runtime!.model, modeId: runtime!.modeId, thinkingOptionId: runtime!.thinkingOptionId, cwd: "." }), enabled: runIn !== "home" && runtime !== null });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ["bots"] });
    onDone();
  };
  const submit = useMutation({ mutationFn: () => save({ botId, ...(automation ? { id: automation.id } : {}), name, prompt, schedule: { ...schedule, timezone }, runIn, overlapPolicy, runtime: runIn !== "home" ? runtime : null, active: automation?.active ?? true }), onSuccess: done });
  const remove = useMutation({ mutationFn: () => act({ botId, id: automation!.id, action: "delete" }), onSuccess: done });
  const timeOk = /^\d{2}:\d{2}$/.test(schedule.time) && Number(schedule.time.slice(0, 2)) < 24 && Number(schedule.time.slice(3)) < 60;
  const missing = !name.trim() ? "Add a name." : !prompt.trim() ? "Say what it should do." : schedule.kind === "cron" ? (!schedule.cron.trim() ? "Add a cron schedule." : null) : !timeOk ? "Use a time like 09:00." : null;

  return (
    <View style={[styles.panel, { marginVertical: 8, gap: 14 }]}>
      <Text style={styles.section}>{automation ? "Edit automation" : "New automation"}</Text>
      <Field label="Name" styles={styles}>
        <TextInput accessibilityLabel="Automation name" style={styles.input} value={name} onChangeText={setName} placeholder="Morning bug digest" maxLength={120} />
      </Field>
      <Field label="What it does" styles={styles} help="What the bot is told at each run.">
        <TextInput accessibilityLabel="What the automation does" style={[styles.input, { minHeight: 72, textAlignVertical: "top" }]} multiline value={prompt} onChangeText={setPrompt} placeholder="Summarize what changed in acme/web and what needs my review." />
      </Field>
      <Field label="When" styles={styles} help="Times follow the timezone saved below, including daylight-saving changes.">
        <View accessibilityRole="radiogroup" style={styles.row}>
          {KINDS.map((kind) => (
            <Chip key={kind.id} label={kind.label} on={schedule.kind === kind.id} styles={styles} onPress={() => setSchedule({ ...schedule, kind: kind.id })} />
          ))}
        </View>
        {schedule.kind === "cron" ? (
          <TextInput accessibilityLabel="Cron schedule" style={styles.input} value={schedule.cron} onChangeText={(cron) => setSchedule({ ...schedule, cron })} placeholder="0 9 * * 1-5" autoCapitalize="none" autoCorrect={false} />
        ) : (
          <View style={styles.row}>
            <Text style={styles.muted}>{schedule.kind === "hourly" ? "At minute" : "At"}</Text>
            <TextInput accessibilityLabel="Time" style={[styles.input, { width: 90 }]} value={schedule.time} onChangeText={(time) => setSchedule({ ...schedule, time })} placeholder="09:00" autoCapitalize="none" />
            {schedule.kind === "weekly" ? (
              <View accessibilityRole="radiogroup" style={styles.row}>
                {DAYS.map((day, index) => (
                  <Chip key={day} label={day} on={schedule.day === index} styles={styles} onPress={() => setSchedule({ ...schedule, day: index })} />
                ))}
              </View>
            ) : null}
          </View>
        )}
      </Field>
      <Field label="Timezone" styles={styles} help="IANA timezone, for example Asia/Kolkata or America/New_York.">
        <TextInput accessibilityLabel="Automation timezone" style={styles.input} value={timezone} onChangeText={setTimezone} autoCapitalize="none" placeholder="Asia/Kolkata" />
      </Field>
      <Field label="Runs in" styles={styles}>
        <View accessibilityRole="radiogroup" style={styles.row}>
          <Chip label="Home Chat" on={runIn === "home"} styles={styles} onPress={() => setRunIn("home")} />
          <Chip label="A new chat each time" on={runIn === "new"} styles={styles} onPress={() => setRunIn("new")} />
          <Chip label="In the background" on={runIn === "background"} styles={styles} onPress={() => setRunIn("background")} />
          <Chip label="This week's workspace" on={runIn === "week"} styles={styles} onPress={() => setRunIn("week")} />
        </View>
      </Field>
      <Field label="Overlapping runs" styles={styles} help="Allow is the default. Skip refuses another attempt while this automation has active or unknown execution. Every bot has a hard limit of 20 active or unknown runs.">
        <View accessibilityRole="radiogroup" style={styles.row}>
          <Chip label="Allow" on={overlapPolicy === "allow"} styles={styles} onPress={() => setOverlapPolicy("allow")} />
          <Chip label="Skip while active or unknown" on={overlapPolicy === "skip"} styles={styles} onPress={() => setOverlapPolicy("skip")} />
        </View>
      </Field>
      {runIn === "background" ? <Text style={styles.small}>A fresh agent each run, hidden from the workspace list. Its final report is posted to Home Chat and starts a reply there. Run permissions are available from the bot's Chats tab.</Text> : null}
      {runIn === "week" ? <Text style={styles.small}>Opens this run as a tab in the workspace for this week's Monday, named after the bot and date. Automations in this mode share that workspace. Uses this schedule's timezone; no report is sent to Home Chat.</Text> : null}
      {runIn === "home" ? <Text style={styles.small}>Uses the Home Chat's existing model and permissions. Delivery is tracked, not task completion.</Text> : <View style={{ gap: 8 }}>
        <SettingsSelect label="Run model" value={runtime?.provider ?? ""} options={[{ value: "", label: "Use bot settings" }, ...(providers.data?.providers.filter((row) => row.supported).map((row) => ({ value: row.id, label: row.label })) ?? [])]} onValueChange={(value) => { const provider = providers.data?.providers.find((row) => row.id === value); setRuntime(provider?.defaultModel ? { provider: value, model: provider.defaultModel, modeId: null, thinkingOptionId: null, providerOptions: {} } : null); }} />
        {runtime && selectedProvider ? <>
          <SettingsSelect label="Model" value={runtime.model} options={selectedProvider.models.map((row) => ({ value: row.id, label: row.label }))} onValueChange={(model) => setRuntime({ ...runtime, model, thinkingOptionId: null })} />
          <SettingsSelect label="Permissions" value={runtime.modeId ?? ""} options={[{ value: "", label: "Provider default" }, ...selectedProvider.modes.map((row) => ({ value: row.id, label: row.label }))]} onValueChange={(modeId) => setRuntime({ ...runtime, modeId: modeId || null })} />
          {selectedModel?.thinkingOptions.length ? <SettingsSelect label="Thinking level" value={runtime.thinkingOptionId ?? ""} options={[{ value: "", label: "Provider default" }, ...selectedModel.thinkingOptions.map((row) => ({ value: row.id, label: row.label }))]} onValueChange={(thinkingOptionId) => setRuntime({ ...runtime, thinkingOptionId: thinkingOptionId || null })} /> : null}
          {controls.data?.controls.map((control) => control.type === "toggle" ? <SettingsSwitch key={control.key} label={control.label} value={runtime.providerOptions[control.key] === true} onValueChange={(value) => setRuntime({ ...runtime, providerOptions: { ...runtime.providerOptions, [control.key]: value } })} /> : <SettingsSelect key={control.key} label={control.label} value={typeof runtime.providerOptions[control.key] === "string" ? runtime.providerOptions[control.key] as string : ""} options={[{ value: "", label: "Provider default" }, ...control.choices]} onValueChange={(value) => { const providerOptions = { ...runtime.providerOptions }; if (value) providerOptions[control.key] = value; else delete providerOptions[control.key]; setRuntime({ ...runtime, providerOptions }); }} />)}
          {controls.error ? <Text style={styles.danger}>Could not load provider controls: {errorText(controls.error)}</Text> : null}
        </> : null}
      </View>}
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
