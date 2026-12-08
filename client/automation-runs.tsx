import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { automationRunAcknowledgeRpc, type AutomationView } from "../shared/bots";
import type { AutomationRun } from "../shared/items";
import { Button, errorText, Tip, type Styles } from "./ui";

export function runLabel(run: AutomationRun): string {
  if (run.outcome === "succeeded") return "Turn finished; deliverable not verified";
  if (run.outcome === "unknown") return "Execution unknown; not replayed";
  if (run.outcome === "launched") return "Dispatch accepted; task completion not tracked";
  if (run.status === "skipped") return "Skipped; no new dispatch";
  return run.outcome?.replace(/_/g, " ") ?? "Legacy launch record; completion not verified";
}

function RunDetails({ botId, id, run, styles, navigation }: { botId: string; id: string; run: AutomationRun; styles: Styles; navigation: PluginScreenProps["navigation"] }) {
  const acknowledge = useRpc(automationRunAcknowledgeRpc);
  const queryClient = useQueryClient();
  const [snapshot, setSnapshot] = useState<AutomationRun | null>(null);
  const [note, setNote] = useState("");
  const mutation = useMutation({
    mutationFn: () => acknowledge({ botId, id, at: snapshot!.at, expected: JSON.stringify(snapshot), note }),
    retry: false,
    onSuccess: async () => { setSnapshot(null); setNote(""); await queryClient.invalidateQueries({ queryKey: ["bots"] }); },
  });
  const mayAcknowledge = !run.acknowledgedAt && (run.outcome === "unknown" || (run.delivery === "uncertain" && !["running", "waiting_permission"].includes(run.outcome ?? "") && run.status !== "running"));
  return <View style={{ gap: 6, paddingVertical: 10, minWidth: 0 }}>
    <Text style={styles.title}>{runLabel(run)}</Text>
    <Text selectable style={styles.small}>Attempt: {run.id ?? "legacy identity unavailable"}{"\n"}Recorded: {run.at}{"\n"}Occurrence: {run.slot ?? "manual or legacy"}{"\n"}Trigger: {run.trigger ?? "unknown"}{"\n"}Phase: {run.phase ?? "not recorded"}{"\n"}Agent: {run.agentId ?? "not recorded"}{"\n"}Turn: {run.turnId ?? "not observed"}</Text>
    <Text selectable style={styles.small}>Started: {run.startedAt ?? "unknown"}{"\n"}Ended: {run.endedAt ?? "unknown"}{"\n"}Last observed: {run.observedAt ?? "unknown"}</Text>
    <Text style={styles.small}>Delivery: {run.delivery ?? "not tracked"}. Evidence: deliverable not verified. Usage unknown; no token, cost or runtime budget is enforced.</Text>
    {Array.from(new Set([run.note, run.dispatchNote, run.deliveryNote].filter((value): value is string => !!value))).map((text) => <Text key={text} selectable style={styles.body}>{text}</Text>)}
    {run.acknowledgedAt ? <Text selectable style={styles.small}>Tracking acknowledged: {run.acknowledgedAt}. Execution or delivery may still exist. This is not success or stopping.{"\n"}{run.acknowledgementNote}</Text> : null}
    <View style={styles.row}>
      {run.agentId && navigation ? <Button kind="quiet" size="small" label="Inspect native agent" styles={styles} onPress={() => navigation.openAgent({ agentId: run.agentId! })} /> : null}
      {mayAcknowledge && !snapshot ? <Button kind="quiet" size="small" label="Acknowledge unknown tracking…" styles={styles} onPress={() => setSnapshot(structuredClone(run))} /> : null}
    </View>
    {snapshot ? <View style={{ gap: 8 }}>
      <Text style={styles.body}>Release tracking capacity only. Execution or delivery may still exist. This does not stop work, send again or mark success. Inspect the exact agent and Home Chat first.</Text>
      <TextInput accessibilityLabel="Reason for acknowledging unknown automation tracking" style={[styles.input, { minHeight: 64 }]} multiline value={note} onChangeText={setNote} maxLength={2000} />
      <View style={styles.row}>
        <Button kind="secondary" size="small" label={mutation.isPending ? "Acknowledging…" : "Release tracking with warning"} disabled={mutation.isPending || !note.trim()} styles={styles} onPress={() => mutation.mutate()} />
        <Button kind="quiet" size="small" label="Keep tracking" disabled={mutation.isPending} styles={styles} onPress={() => setSnapshot(null)} />
        {JSON.stringify(snapshot) !== JSON.stringify(run) ? <Button kind="quiet" size="small" label="Review refreshed snapshot" disabled={mutation.isPending} styles={styles} onPress={() => { setSnapshot(structuredClone(run)); mutation.reset(); }} /> : null}
      </View>
      {mutation.error ? <Text accessibilityRole="alert" style={styles.danger}>{errorText(mutation.error)} Refresh saved runs, then inspect and acknowledge the new snapshot. Your note is retained.</Text> : null}
    </View> : null}
  </View>;
}

export function AutomationRuns({ botId, automation, styles, navigation }: { botId: string; automation: AutomationView; styles: Styles; navigation: PluginScreenProps["navigation"] }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(5);
  const queryClient = useQueryClient();
  const refresh = useMutation({ mutationFn: () => queryClient.refetchQueries({ queryKey: ["bots"], type: "active" }, { throwOnError: true }), retry: false });
  return <View style={{ gap: 6, minWidth: 0 }}>
    <Tip styles={styles} accessibilityRole="button" accessibilityLabel={`Runs for ${automation.name}`} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ paddingVertical: 6 }}>
      <Text style={styles.link}>{open ? "Hide runs" : `Runs (${automation.runs.length})`}</Text>
    </Tip>
    {open ? <>
      <Text style={styles.small}>Saved observations, not independent proof. Up to 20 active or unknown runs per bot; 100 protected records per automation. Unknowns are never automatically replayed.</Text>
      <Button kind="quiet" size="small" label={refresh.isPending ? "Refreshing…" : "Refresh saved runs"} disabled={refresh.isPending} styles={styles} onPress={() => refresh.mutate()} />
      {refresh.error ? <Text accessibilityRole="alert" style={styles.danger}>Could not refresh: {errorText(refresh.error)}. Saved observations remain below.</Text> : null}
      {!automation.runs.length ? <Text style={styles.small}>No runs recorded. Scheduled and Run now attempts will appear here.</Text> : null}
      {automation.runs.slice(0, shown).map((run) => <RunDetails key={run.id ?? run.at} botId={botId} id={automation.id} run={run} styles={styles} navigation={navigation} />)}
      {automation.runs.length > shown ? <Button kind="quiet" size="small" label={`Show next ${Math.min(5, automation.runs.length - shown)} runs`} styles={styles} onPress={() => setShown(shown + 5)} /> : null}
    </> : null}
  </View>;
}
