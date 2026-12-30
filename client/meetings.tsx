import { useRpc } from "@getpaseo/plugin/client";
import { SettingsSwitch, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { actionItems, audioRpc, notesRpc } from "../shared/meetings";
import { Button, errorText, Field, type Styles } from "./ui";
import { audioChunk, canRecord, downloadAudio, recordMeeting } from "./web";

export function MeetingsPanel({ styles, onRecording }: {styles:Styles; onRecording(active:boolean):void}) {
  const call = useRpc(notesRpc), audio = useRpc(audioRpc);
  const cache = useQueryClient();
  const key = ["bots","meeting-notes"];
  const notes = useQuery({ queryKey:key, queryFn:() => call({action:"list"}),gcTime:0,retry:false });
  const [consent, setConsent] = useState(false);
  const [pcm, setPcm] = useState<Uint8Array>();
  const [phase, setPhase] = useState("");
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [transcript, setTranscript] = useState("");
  const [tasks, setTasks] = useState("");
  const [removing, remove] = useState("");
  const [opened, show] = useState("");
  const stop = useRef<() => void>(undefined);
  const generation = useRef(0);
  const upload = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const clear = async () => {
    const id = upload.current;
    upload.current = "";
    if (id) await audio({action:"clear",id});
  };
  useEffect(() => () => {
    generation.current++; stop.current?.(); clearTimeout(timer.current);
    void clear().catch(() => console.warn("Botwise recording cleanup unconfirmed. Temporary data expires automatically."));
  },[]);
  const save = useMutation({mutationFn:call,retry:false,gcTime:0,onSuccess:(rows,input) => {
    remove(""); cache.setQueryData(key,rows);
    if (input.action === "save") { show(rows[0].id); setTitle(""); setTranscript(""); setTasks(""); setConsent(false); }
  }});
  const record = async () => {
    const epoch = ++generation.current;
    onRecording(true); setError(""); setPhase("Requesting microphone");
    try {
      await recordMeeting(bytes => {
        onRecording(false); setPhase(""); setConsent(false);
        if (bytes.length) setPcm(bytes); else setError("No audio captured. Check microphone access.");
      }, () => generation.current !== epoch, release => { stop.current = release; });
      if (generation.current === epoch) setPhase("Recording");
    } catch (e) { if (generation.current === epoch) { onRecording(false); setError(errorText(e)); setPhase(""); } }
  };
  const transcribe = async () => {
    if (!pcm || upload.current) return;
    const epoch = ++generation.current;
    setError(""); setPhase("Sending audio to this Paseo host");
    try {
      const { id } = await audio({action:"start",consent:true});
      upload.current = id;
      let count = 0;
      for (let i=0;i<pcm.length;i+=192000) {
        if (generation.current !== epoch) return;
        await audio({action:"chunk",id,index:count++,data:audioChunk(pcm.subarray(i,i+192000))});
      }
      if (generation.current !== epoch) return;
      setPhase("Transcribing locally");
      let result = await audio({action:"finish",id,count});
      while (result.state === "working" && generation.current === epoch) {
        await new Promise<void>(resolve => { timer.current = setTimeout(resolve,1200); });
        if (generation.current !== epoch) return;
        result = await audio({action:"status",id});
      }
      if (!result.text) throw new Error("No transcript. Check macOS 26+, Swift and installed US English speech support, or paste notes.");
      setTranscript(result.text); setTasks(actionItems(result.text).join("\n"));
    } catch (e) { setError(errorText(e)); }
    finally {
      try { await clear(); } catch { setError("Temporary cleanup unconfirmed. The recording expires within 15 minutes."); }
      setPhase("");
    }
  };
  const busy = !!phase || save.isPending;
  const actions = tasks.split("\n").map(line => line.trim()).filter(Boolean);
  return <View style={styles.stack}>
    <Text style={styles.section}>Meeting notes</Text>
    <Text style={styles.muted}>Record this device’s microphone for up to one hour. Only Transcribe sends audio to the selected Paseo host. Download before leaving this view to keep audio. Save notes to keep the text on that host.</Text>
    {canRecord() && !pcm ? <>
      <SettingsSwitch label="Everyone agreed to recording" value={consent} disabled={busy} onValueChange={setConsent} />
      {phase === "Recording" ? <Button label="Stop recording" kind="primary" styles={styles} onPress={() => stop.current?.()} /> : <Button label="Start recording" styles={styles} disabled={busy || !consent || !notes.data} onPress={() => void record()} />}
    </> : null}
    {phase === "Requesting microphone" ? <Button styles={styles} label="Cancel startup" onPress={() => { generation.current++; stop.current?.(); setPhase(""); onRecording(false); setConsent(false); }} /> : null}
    {phase ? <Text accessibilityLiveRegion="polite" style={styles.warning}>{phase}…</Text> : null}
    {pcm ? <View style={styles.row}>
      <Button label={`Download WAV (${Math.ceil(pcm.length/32000)} s)`} styles={styles} onPress={() => downloadAudio(pcm)} />
      <Button label="Transcribe" styles={styles} disabled={busy || !!transcript.trim() || !!tasks.trim()} onPress={() => void transcribe()} />
      <Button label="Discard audio" styles={styles} disabled={busy} onPress={() => setPcm(undefined)} />
    </View> : null}
    {error || notes.error || save.error ? <Text accessibilityRole="alert" style={styles.danger}>{error || errorText(notes.error ?? save.error)}</Text> : null}
    <Field label="Meeting title" styles={styles}><TextInput accessibilityLabel="Meeting title" style={styles.input} editable={!busy} maxLength={120} value={title} onChangeText={setTitle} /></Field>
    <Field label="Transcript" styles={styles} help="Edit the transcript or paste notes from any device."><TextInput accessibilityLabel="Transcript" style={[styles.input,{minHeight:120}]} multiline editable={!busy} maxLength={120000} value={transcript} onChangeText={setTranscript} /></Field>
    <Button label="Suggest action items" styles={styles} disabled={busy || !transcript.trim() || !!tasks.trim()} onPress={() => { const lines = actionItems(transcript); setTasks(lines.join("\n")); setError(lines.length ? "" : "No explicit action found. Add one below."); }} />
    <Field label="Action items" styles={styles} help="Review English suggestions. One action per line, up to 50. Nothing runs automatically."><TextInput accessibilityLabel="Action items" style={[styles.input,{minHeight:80}]} multiline editable={!busy} value={tasks} onChangeText={setTasks} /></Field>
    <Button label="Save meeting" styles={styles} kind="primary" disabled={busy || !title.trim() || !transcript.trim()} onPress={() => save.mutate({ action:"save",title,transcript,actions })} />
    <View style={styles.row}><Text style={styles.section}>Saved meetings</Text><Button label="Refresh" kind="quiet" styles={styles} onPress={() => void notes.refetch()} /></View>
    {!notes.data?.length ? <Text style={styles.muted}>{notes.isPending ? "Loading…" : "No saved meetings."}</Text> : null}
    {notes.data?.map(row => <View key={row.id} style={styles.listRow}>
      <Button label={row.title} styles={styles} onPress={() => { remove(""); show(opened === row.id ? "" : row.id); }} />
      <Text style={styles.muted}>{new Date(row.at).toLocaleString()} · {row.actions.filter(a => !a.done).length} open</Text>
      {opened === row.id ? <>
        {row.actions.map((task,index) => <SettingsSwitch key={index} label={task.text} value={task.done} disabled={busy} onValueChange={() => save.mutate({action:"toggle",id:row.id,revision:row.revision,index})} />)}
        <Text selectable style={styles.body}>{row.transcript}</Text>
        {removing === row.id ? <View style={styles.row}>
          <Button label="Keep meeting" styles={styles} onPress={() => remove("")} />
          <Button label="Confirm permanent deletion" styles={styles} disabled={busy} onPress={() => save.mutate({action:"delete",id:row.id,revision:row.revision})} />
        </View> : <Button label="Delete transcript and actions" styles={styles} disabled={busy} onPress={() => remove(row.id)} />}
      </> : null}
    </View>)}
  </View>;
}
