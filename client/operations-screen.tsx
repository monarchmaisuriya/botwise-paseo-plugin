import { type PluginScreenProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { listBotsRpc } from "../shared/bots";
import { pipelineActionRpc, pipelineListRpc, pipelineSaveRpc, pipelineStartRpc } from "../shared/pipeline-rpc";
import type { PipelineRun } from "../shared/pipelines";
import { pipelineStartSettings } from "../shared/pipeline-start-settings";
import { BotsScreen } from "./bots-screen";
import { OperationsInbox } from "./operations-inbox";
import { operationDestination, operationLabel, orderedOperationTabs, type OperationDestination } from "./operations-model";
import { PipelineRunView } from "./pipeline-run";
import { PipelinesScreen } from "./pipelines-screen";
import { confirmedPipelineStart, savedPipelineStart } from "./pipeline-start-model";
import { Button, errorText, hovered, NavTabs, Tip, useStyles } from "./ui";

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;
type Props = PluginScreenProps & { openScreen: OpenScreen };

export function OperationsScreen(props: Props) {
  const { theme, layout, params, navigation, openScreen } = props;
  const styles = useStyles(theme, layout.compact);
  const section = operationDestination(params.section);
  const read = useRpc(pipelineListRpc);
  const listBots = useRpc(listBotsRpc);
  const save = useRpc(pipelineSaveRpc);
  const start = useRpc(pipelineStartRpc);
  const action = useRpc(pipelineActionRpc);
  const cache = useQueryClient();
  const data = useQuery({ queryKey: ["pipelines"], queryFn: () => read({}), refetchInterval: 5_000 });
  const bots = useQuery({ queryKey: ["bots", "list"], queryFn: () => listBots({}), refetchInterval: 15_000 });
  const [dirty, setDirty] = useState(false);
  const [destination, setDestination] = useState<OperationDestination | null>(null);
  const [editorGeneration, setEditorGeneration] = useState(0);
  const startSettings = useSettings(pipelineStartSettings);
  const [recoveringStart, setRecoveringStart] = useState(false);
  const [startRecoveryError, setStartRecoveryError] = useState<string | null>(null);
  const [abandonStart, setAbandonStart] = useState<{ requestKey: string; revision: string } | null>(null);
  const go = (next: OperationDestination) => {
    if (dirty && next !== section) { setDestination(next); return; }
    openScreen({ screenId: "bots", params: { section: next } });
  };
  const refresh = () => cache.invalidateQueries({ queryKey: ["pipelines"] });
  const openRun = (runId: string) => openScreen({ screenId: "bots", params: { section: "runs", run: runId } });
  const runs = data.data?.runs ?? [];
  const selected = params.run ? runs.find((run) => run.id === params.run) : null;
  const decisions = runs.filter((run) => run.state === "unknown" || run.instances.some((instance) => instance.state === "needs_input"));
  const failures = data.data?.failures ?? [];
  const pendingKey = startSettings.status === "ready" ? startSettings.values.pending?.requestKey : undefined;
  const confirmedStart = confirmedPipelineStart(startSettings.status === "ready" ? startSettings.values.pending : null, runs);
  useEffect(() => {
    if (!confirmedStart || startSettings.status !== "ready" || !startSettings.values.pending) return;
    void startSettings.save({ pending: null }, startSettings.revision).then((saved) => { if (!saved) setStartRecoveryError("The run is recorded, but request acknowledgement could not be saved. Refresh before starting more work."); }).catch((error) => setStartRecoveryError(errorText(error)));
  }, [confirmedStart?.id, pendingKey, startSettings.status === "ready" ? startSettings.revision : null]);
  const labels = { inbox: "Inbox", runs: "Runs", workflows: "Workflows", bots: "Bots" };
  const icons = { inbox: "Inbox", runs: "History", workflows: "Workflow", bots: "Bot" };
  return <View style={styles.screen}>
    <View style={styles.navigation}>
      <NavTabs<OperationDestination> styles={styles} value={section} tabs={orderedOperationTabs().map((id) => ({ id, label: labels[id], icon: icons[id], count: id === "inbox" ? decisions.length || undefined : undefined }))} onChange={go} />
      {destination ? <View style={styles.banner}><Text style={styles.warning}>Leave this workflow draft? Unsaved changes will be discarded.</Text><View style={styles.row}><Button label="Discard draft and leave" kind="danger" styles={styles} onPress={() => { setDirty(false); setEditorGeneration((value) => value + 1); const next = destination; setDestination(null); openScreen({ screenId: "bots", params: { section: next } }); }} /><Button label="Keep editing" styles={styles} onPress={() => setDestination(null)} /></View></View> : null}
    </View>
    <View style={section === "bots" ? { flex: 1 } : { display: "none" }}><BotsScreen {...props} /></View>
    <ScrollView style={section === "bots" ? { display: "none" } : styles.screen} contentContainerStyle={styles.content}>
      {data.error ? <View style={styles.banner}><Text accessibilityRole="alert" style={styles.danger}>Could not refresh workflows: {errorText(data.error)}. Showing saved observations, not guaranteed live state.</Text><Button label="Refresh workflows" styles={styles} onPress={() => void data.refetch()} /></View> : null}
      {data.data?.schedulingBlocked ? <Text accessibilityRole="alert" style={styles.warning}>{data.data.schedulingBlocked} Manual and existing runs remain available.</Text> : null}
      {startSettings.status === "ready" && startSettings.values.pending ? <View style={styles.banner}><Text style={styles.warning}>A workflow start request is awaiting confirmation on this device. Resolve this exact request before starting different work.</Text><Text style={styles.small}>{startSettings.values.pending.definitionId} · reviewed revision {startSettings.values.pending.expectedDefinitionRevision}</Text><View style={styles.row}><Button label={recoveringStart ? "Resolving…" : "Resolve saved start request"} disabled={recoveringStart} styles={styles} onPress={() => { if (startSettings.status !== "ready" || !startSettings.values.pending) return; const pending = startSettings.values.pending; setRecoveringStart(true); setStartRecoveryError(null); void start(pending).then(async ({ run }) => { if (!await startSettings.save({ pending: null }, startSettings.revision)) throw new Error("Run found, but local request acknowledgement was not saved. Resolve it again; the same key will not dispatch twice."); await refresh(); openRun(run.id); }).catch((error) => setStartRecoveryError(errorText(error))).finally(() => setRecoveringStart(false)); }} /></View>{startRecoveryError ? <Text style={styles.danger}>{startRecoveryError} Inspect Runs before explicitly abandoning this request.</Text> : null}</View> : null}
      {startSettings.status === "ready" && startSettings.values.pending ? <View style={styles.stack}><Button label="Inspect run inventory" styles={styles} onPress={() => go("runs")} /><Button label="Abandon saved start request…" kind="quiet" styles={styles} onPress={() => { if (startSettings.status === "ready" && startSettings.values.pending) setAbandonStart({ requestKey: startSettings.values.pending.requestKey, revision: startSettings.revision }); }} />{abandonStart ? <View style={styles.banner}><Text style={styles.warning}>Abandon only after inspecting Runs. This clears device tracking, does not cancel a possible run, and a new start can duplicate existing work.</Text>{abandonStart.requestKey !== startSettings.values.pending.requestKey || abandonStart.revision !== startSettings.revision ? <Text style={styles.danger}>Request tracking changed. Close this confirmation and inspect the current request again.</Text> : null}<View style={styles.row}><Button label="I inspected Runs; clear request tracking" kind="danger" styles={styles} disabled={recoveringStart || abandonStart.requestKey !== startSettings.values.pending.requestKey || abandonStart.revision !== startSettings.revision} onPress={() => { if (startSettings.status !== "ready" || startSettings.values.pending?.requestKey !== abandonStart.requestKey || startSettings.revision !== abandonStart.revision) return; void startSettings.save({ pending: null }, abandonStart.revision).then((saved) => { if (!saved) setStartRecoveryError("Could not clear request tracking; refresh settings before acting."); else setAbandonStart(null); }).catch((error) => setStartRecoveryError(errorText(error))); }} /><Button label="Keep tracking" styles={styles} onPress={() => setAbandonStart(null)} /></View></View> : null}</View> : null}
      {(section === "inbox" || section === "runs") && failures.length ? <View style={styles.stack}><Text style={styles.section}>Scheduled starts needing review</Text>{failures.slice(0, 10).map((failure) => <View key={`${failure.definitionId}:${failure.requestKey}`} style={styles.listRow}><Text style={styles.title}>{data.data?.definitions.find((definition) => definition.id === failure.definitionId)?.name ?? "Workflow"}</Text><Text selectable style={styles.danger}>{failure.note}</Text><Text style={styles.small}>{failure.at} · This occurrence was not retried. Review setup before starting a new run.</Text><View style={styles.row}><Button label="Review workflow setup" styles={styles} onPress={() => go("workflows")} /></View></View>)}{failures.length > 10 ? <Text style={styles.small}>{failures.length - 10} older start failures remain in the saved ledger.</Text> : null}</View> : null}
      {section === "inbox" ? <>
        {data.isPending ? <Text style={styles.muted}>Checking workflow decisions…</Text> : null}
        {decisions.map((run) => <View key={run.id} style={styles.listRow}><Text style={styles.title}>{run.definition.name}</Text><Text style={styles.warning}>{operationLabel(run.state)} · {run.instances.filter((instance) => instance.state === "needs_input").length} pending decisions</Text><View style={styles.row}><Button label={run.state === "unknown" ? "Inspect workflow execution" : "Review workflow decision"} styles={styles} onPress={() => openRun(run.id)} /></View></View>)}
        <OperationsInbox styles={styles} navigation={navigation} openScreen={openScreen} />
      </> : null}
      {section === "runs" ? selected ? <PipelineRunView key={selected.id} run={selected} styles={styles} onBack={() => go("runs")} onOpenAgent={(agentId) => navigation?.openAgent({ agentId })} onRefresh={() => void data.refetch()} refreshing={data.isFetching} onAction={async (input) => { const result = await action({ runId: selected.id, ...input }); cache.setQueryData(["pipelines"], (current: typeof data.data) => current ? { ...current, runs: current.runs.map((run) => run.id === result.run.id ? result.run : run) } : current); await refresh(); }} /> : <View style={styles.stack}>
        <Text accessibilityRole="header" style={styles.heading}>Runs</Text><Text style={styles.muted}>Execution records are separate from deliverable verification.</Text>
        {params.run && !data.isPending && !data.error ? <Text style={styles.warning}>That run is not in the current inventory. Refresh or choose another run.</Text> : null}
        {data.isPending ? <Text style={styles.muted}>Loading runs…</Text> : null}
        {!data.isPending && !data.error && !runs.length ? <><Text style={styles.title}>No workflow runs yet</Text><View style={styles.row}><Button label="Browse workflows" styles={styles} onPress={() => go("workflows")} /></View></> : null}
        {runs.map((run) => <RunRow key={run.id} run={run} styles={styles} open={() => openRun(run.id)} />)}
      </View> : null}
      <View style={section === "workflows" ? undefined : { display: "none" }}>
        <PipelinesScreen key={editorGeneration} definitions={data.data?.definitions ?? []} bots={(bots.data?.bots ?? []).map(({ bot }) => ({ id: bot.id, name: bot.name }))} styles={styles} loading={data.isPending} error={data.error ? errorText(data.error) : bots.error ? `Bot choices unavailable: ${errorText(bots.error)}` : null} onRefresh={() => { void data.refetch(); void bots.refetch(); }} onDirtyChange={setDirty} onOpenRun={openRun}
          onSave={async (definition, { isNew }) => { await save({ definition, expectedRevision: isNew ? null : definition.revision }); await refresh(); }}
          onStart={async (definitionId, inputs, expectedDefinitionRevision) => { if (startSettings.status !== "ready") throw new Error("Start-request storage is not ready; no workflow was dispatched."); const pending = savedPipelineStart(startSettings.values.pending, definitionId, expectedDefinitionRevision, inputs, `owner:${Date.now()}:${Math.random().toString(36).slice(2)}`); if (!await startSettings.save({ pending }, startSettings.revision)) throw new Error("Could not save start-request identity; no workflow was dispatched."); const result = await start(pending); await refresh(); return result.run; }} />
      </View>
    </ScrollView>
  </View>;
}

function RunRow({ run, styles, open }: { run: PipelineRun; styles: ReturnType<typeof useStyles>; open(): void }) {
  const done = run.instances.filter((instance) => instance.state === "succeeded").length;
  const total = Math.max(1, run.instances.length);
  const c = styles.colors;
  const tone = run.state === "failed" || run.state === "unknown" ? c.statusDanger : run.instances.some((instance) => instance.state === "needs_input") ? c.statusWarning : c.foreground;
  return <Tip styles={styles} tooltip={`Open run ${run.definition.name}`} accessibilityRole="button" accessibilityLabel={`Open run ${run.definition.name}, ${operationLabel(run.state)}`} onPress={open} style={(state) => [styles.card, { gap: 8 }, hovered(state) ? styles.cardHover : null]}>
    <View style={styles.spread}><Text style={styles.section} numberOfLines={1}>{run.definition.name}</Text><Text style={styles.small}>{new Date(run.createdAt).toLocaleString()}</Text></View>
    <View style={{ height: 6, borderRadius: 999, backgroundColor: c.surface2, overflow: "hidden" }} accessibilityLabel={`${done} of ${run.instances.length} steps finished`}><View style={{ width: `${Math.round((done / total) * 100)}%`, height: 6, backgroundColor: tone }} /></View>
    <Text style={[styles.small, { color: tone }]}>{operationLabel(run.state)} · {done}/{run.instances.length} steps finished</Text>
  </Tip>;
}
