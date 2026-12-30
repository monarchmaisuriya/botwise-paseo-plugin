import { MeetingsPanel } from "./meetings";
import { LibraryPanel } from "./library";
import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { ScrollView, SettingsSwitch, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { teamsRpc } from "../shared/teams";
import { Button, errorText, Field, type Styles, useStyles } from "./ui";

type Props = PluginScreenProps & { go(input: { screenId: string; params?: Record<string,string> }): void };
export function CrewScreen({ theme, layout, go, navigation }: Props) {
  const styles = useStyles(theme, layout.compact);
  const [page, show] = useState("Teams");
  const [meetingOpen, keepMeeting] = useState(false);
  const [recording, setRecording] = useState(false);
  return <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
    <View style={styles.row}>{["Teams", "Apps", "Library", "Meetings"].map(label => <Button key={label} label={label} styles={styles} kind={page === label ? "primary" : "secondary"} disabled={recording && label !== "Meetings"} onPress={() => { if (label === "Meetings") keepMeeting(true); show(label); }} />)}</View>
    {page === "Apps" || page === "Library" ? <LibraryPanel navigation={navigation} styles={styles} apps={page === "Apps"} open={(botId,section) => go({screenId:"bot",params:{ botId,section,tab:section === "connectors" ? "settings" : "knowledge" }})} /> : null}
    {meetingOpen ? <View style={{display:page === "Meetings" ? "flex" : "none"}}><MeetingsPanel styles={styles} onRecording={setRecording} /></View> : null}
    <View style={{display:page === "Teams" ? "flex" : "none"}}><Discussion styles={styles} go={go} /></View>
  </ScrollView>;
}

function Discussion({ styles, go }: { styles: Styles; go: Props["go"] }) {
  const call = useRpc(teamsRpc);
  const cache = useQueryClient();
  const key = ["bots", "teams"];
  const query = useQuery({ queryKey: key, queryFn: () => call({ action: "list" }), gcTime: 0, refetchInterval: q => q.state.data?.discussions.some(row => row.state === "running") ? 4000 : false });
  const [selected, select] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [lead, setLead] = useState("");
  const [members, setMembers] = useState<string[]>([]);
  const [question, setQuestion] = useState("");
  const save = useMutation({ mutationFn: call, retry: false, onSuccess: (result, input) => {
    cache.setQueryData(key, result);
    if (input.action === "save") { select(result.teams[0].id); setName(""); setInstructions(""); setMembers([]); setLead(""); }
    setQuestion("");
  } });
  if (!query.data) return <Text style={styles.muted}>{query.error ? errorText(query.error) : "Loading teams…"}</Text>;
  const { teams, bots, discussions } = query.data;
  const team = teams.find(t => t.id === (selected ?? teams[0]?.id));
  const history = discussions.filter(row => row.team === team?.id);
  const bot = (id: string) => bots.find(b => b.id === id);
  const busy = save.isPending;
  return <View style={styles.stack}>
    <View style={styles.row}>
      {teams.map(row => <Button key={row.id} label={row.name} styles={styles} disabled={busy || !!question} kind={row === team ? "primary" : "secondary"} onPress={() => select(row.id)} />)}
      <Button label="New team" styles={styles} disabled={busy || !!question} onPress={() => select("")} />
      <Button label="Refresh" styles={styles} kind="quiet" onPress={() => void query.refetch()} />
    </View>
    {query.error || save.error ? <Text accessibilityRole="alert" style={styles.danger}>{errorText(query.error ?? save.error)}</Text> : null}
    {team ? <>
      <Text style={styles.section}>{team.name}</Text>
      <Text style={styles.muted}>Lead: {bot(team.lead)?.name ?? "Unavailable"} · {team.members.map(id => bot(id)?.name ?? "Unavailable").join(", ")}</Text>
      <Text style={styles.muted}>{team.instructions}</Text>
      <Text style={styles.muted}>All members use Claude plan mode in {bot(team.lead)?.cwd ?? "the lead’s folder"}. They receive your question and excerpts from the last two rounds. The lead combines their answers.</Text>
      <Field label="Ask the team" styles={styles}><TextInput accessibilityLabel="Ask the team" style={styles.input} multiline maxLength={2000} value={question} onChangeText={value => { select(team.id); setQuestion(value); }} editable={!busy} /></Field>
      <Button kind="primary" styles={styles} label={busy ? "Starting…" : "Send to team"} disabled={busy || !question.trim() || history[0]?.state === "running" || query.isError} onPress={() => save.mutate({ action: "ask", id: team.id, previous: history[0]?.id ?? null, question })} />
      {history.map(row => <View key={row.id} style={styles.listRow}>
        <Text style={styles.title}>{row.question}</Text>
        {row.replies.map((reply,i) => <View key={i} style={styles.stack}>
          <Text style={styles.muted}>{i === row.replies.length-1 ? "Combined answer · " : ""}{reply.name} · {reply.state}</Text>
          {reply.result ? <Text selectable style={styles.body}>{reply.result}</Text> : null}
        </View>)}
        <Button kind="quiet" label="Inspect run" styles={styles} onPress={() => go({ screenId: "bots", params: { section: "runs", run: row.id } })} />
      </View>)}
    </> : <>
      <Text style={styles.section}>Create a standing team</Text>
      <Text style={styles.muted}>Choose an enabled Claude lead and one to four other Claude bots. The roster is fixed to keep discussion history within this team.</Text>
      {bots.length < 2 ? <Button label="Create another bot" styles={styles} onPress={() => go({screenId:"new-bot"})} /> : null}
      <Field label="Team name" styles={styles}><TextInput style={styles.input} accessibilityLabel="Team name" maxLength={60} value={name} onChangeText={setName} /></Field>
      <Field label="Standing instructions" styles={styles}><TextInput style={styles.input} accessibilityLabel="Standing instructions" multiline maxLength={1500} value={instructions} onChangeText={setInstructions} /></Field>
      <Text style={styles.title}>Lead</Text>
      <View style={styles.row}>{bots.map(b => <Button key={b.id} styles={styles} label={b.name} kind={lead === b.id ? "primary" : "secondary"} onPress={() => { setLead(b.id); setMembers(members.filter(id => id !== b.id)); }} />)}</View>
      {bots.filter(b => b.id !== lead).map(b => <SettingsSwitch key={b.id} label={`Include ${b.name}`} value={members.includes(b.id)} disabled={!members.includes(b.id) && members.length >= 4} onValueChange={on => setMembers(on ? [...members,b.id] : members.filter(id => id !== b.id))} />)}
      <Button label="Save team" kind="primary" styles={styles} disabled={busy || !name.trim() || !lead || !members.length} onPress={() => save.mutate({ action: "save", roster: { name, instructions, lead, members } })} />
    </>}
  </View>;
}
