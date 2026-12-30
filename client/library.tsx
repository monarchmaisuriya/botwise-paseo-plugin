import { startChatRpc } from "../shared/bots";
import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { SettingsSwitch, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { libraryRpc } from "../shared/library";
import { CONNECTOR_NAMES } from "../shared/connectors";
import { Button, errorText, Field, type Styles } from "./ui";

export function LibraryPanel({ styles, apps, open, navigation }: { navigation: PluginScreenProps["navigation"]; styles: Styles; apps: boolean; open(bot: string, section: string): void }) {
  const call = useRpc(libraryRpc);
  const start = useRpc(startChatRpc);
  const chat = useMutation({mutationFn: (botId:string) => start({botId,library:true}),retry:false,onSuccess: ({agentId}) => navigation?.openAgent({agentId})});
  const cache = useQueryClient();
  const [selected, select] = useState<string>();
  const [editing, edit] = useState("");
  const [label, setLabel] = useState("");
  const key = ["bots", "library", selected];
  const query = useQuery({ queryKey:key, queryFn: () => call({ action:"list", botId:selected }), gcTime:0 });
  const save = useMutation({ mutationFn:call, retry:false, gcTime:0, onSuccess: result => {
    edit(""); setLabel(""); cache.setQueryData(key,result);
    void cache.invalidateQueries({ queryKey:["bots"] });
  } });
  const data = query.data;
  useEffect(() => { if (!selected && data?.selected) select(data.selected); }, [selected,data?.selected]);
  const bot = data?.bots.find(row => row.id === data.selected);
  const busy = save.isPending || query.isFetching || chat.isPending;
  const entries = data?.resources.filter(row => !apps || row.kind === "mcp") ?? [];
  return <View style={styles.stack}>
    <Text style={styles.section}>{apps ? "Connected apps" : "Shared Skills & MCP"}</Text>
    <Text style={styles.muted}>{apps ? "Choose which connections this bot may use. Native switches control incoming requests in the configured channels, repositories or projects." : "Publish a fixed copy from one bot, then select another bot to grant access. Private entries always take priority."}</Text>
    <View style={styles.row}>{data?.bots.map(row => <Button key={row.id} styles={styles} label={row.name} disabled={busy} kind={bot?.id === row.id ? "primary" : "secondary"} onPress={() => { edit(""); save.reset(); select(row.id); }} />)}
      <Button label="Refresh" kind="quiet" styles={styles} disabled={busy} onPress={() => { edit(""); void query.refetch(); }} />
    </View>
    {save.error || query.error ? <Text accessibilityRole="alert" style={styles.danger}>{errorText(save.error ?? query.error)}</Text> : null}
    {query.isPending ? <Text style={styles.muted}>Loading connections…</Text> : null}
    {data && !bot ? <Text style={styles.muted}>Create a bot to manage access.</Text> : null}
    {data && bot ? <>
      {navigation ? <Button label={`New chat with ${bot.name}`} disabled={busy || chat.isPending} styles={styles} onPress={() => chat.mutate(bot.id)} /> : null}
      {chat.error ? <Text style={styles.danger}>{errorText(chat.error)}</Text> : null}
      {apps ? <>
        {data.connections.map(row => <SettingsSwitch key={row.kind} label={CONNECTOR_NAMES[row.kind]} hint={`${row.connected ? row.state : "Not connected"} · ${bot.connectors[row.kind] ? "Configured" : "Set up on this bot first"}`} value={!!bot.connectors[row.kind]?.on} disabled={busy || !bot.connectors[row.kind]} onValueChange={enabled => save.mutate({action:"native",botId:bot.id,kind:row.kind,enabled,updatedAt:bot.updatedAt})} />)}
        <Button styles={styles} label="Set up connections & scopes" onPress={() => open(bot.id,"connectors")} />
        <Text style={styles.title}>Other apps via MCP</Text>
      </> : null}
      <Text style={styles.muted}>Shared tools grant the entire server account only to chats started here. Close existing chats to end their access. Private servers and snapshots are independent.</Text>
      {!entries.length ? <Text style={styles.muted}>No shared {apps ? "apps. Add an MCP server, then publish it in Library." : "resources yet."}</Text> : null}
      {entries.map(row => <View style={styles.listRow} key={row.id}>
        <SettingsSwitch label={row.label} hint={`${row.kind === "skill" ? "Skill" : "MCP"} · ${row.name} · Granted to ${row.grants.length} bot(s)`} value={row.grants.includes(bot.id)} disabled={busy} onValueChange={enabled => save.mutate({action:"grant",id:row.id,revision:row.revision,botId:bot.id,enabled})} />
        <Button styles={styles} size="small" label={editing === row.id ? "Hide details" : "Inspect snapshot"} onPress={() => edit(editing === row.id ? "" : row.id)} />
        {editing === row.id ? <><Text selectable style={styles.body}>{row.description}</Text><Text style={styles.muted}>Access: {row.grants.map(id => data.bots.find(b => b.id === id)?.name ?? "Removed bot").join(", ") || "None"}</Text>
          {!apps ? <Button label="Remove snapshot for all bots" styles={styles} disabled={busy} onPress={() => save.mutate({action:"remove",id:row.id,revision:row.revision,botId:bot.id})} /> : null}</> : null}
      </View>)}
      <View style={styles.row}><Button label="Manage MCP servers" styles={styles} onPress={() => open(bot.id,"skills-tools")} />
        {!apps ? <Button label="Manage private Skills" styles={styles} onPress={() => open(bot.id,"skills")} /> : null}</View>
      {!apps ? <>
        <Text style={styles.title}>Publish from {bot.name}</Text>
        {!data.inventory.length ? <Text style={styles.muted}>This bot has no enabled private Skills or servers.</Text> : null}
        {data.inventory.map(row => {
          const id = `${row.kind}:${row.name}`;
          return <View key={id} style={styles.listRow}>
            <Button label={`${row.kind === "skill" ? "Skill" : "MCP"} · ${row.name}`} styles={styles} onPress={() => { edit(id); setLabel(row.name); }} />
            {editing === id ? <>
              <Text selectable style={styles.muted}>{row.kind === "skill" ? row.description : `${row.description} server. Copies its settings, including credentials, to private storage on this host. No bot receives access yet.`}</Text>
              <Field label="Library name" styles={styles}><TextInput accessibilityLabel="Library name" value={label} maxLength={80} onChangeText={setLabel} style={styles.input} /></Field>
              <Button label="Publish snapshot" styles={styles} disabled={busy || !label.trim()} onPress={() => save.mutate({action:"publish",botId:bot.id,kind:row.kind,name:row.name,revision:row.revision,label})} />
            </> : null}
          </View>;
        })}
      </> : null}
    </> : null}
  </View>;
}
