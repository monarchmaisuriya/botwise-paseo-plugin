import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { automationActionRpc, automationSaveRpc, type AutomationView } from "../shared/bots";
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ["bots"] });
    onDone();
  };
  const submit = useMutation({ mutationFn: () => save({ botId, ...(automation ? { id: automation.id } : {}), name, prompt, schedule, runIn, active: automation?.active ?? true }), onSuccess: done });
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
      <Field label="When" styles={styles} help="This computer's local time.">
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
      <Field label="Runs in" styles={styles}>
        <View accessibilityRole="radiogroup" style={styles.row}>
          <Chip label="Home Chat" on={runIn === "home"} styles={styles} onPress={() => setRunIn("home")} />
          <Chip label="A new chat each time" on={runIn === "new"} styles={styles} onPress={() => setRunIn("new")} />
        </View>
      </Field>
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
