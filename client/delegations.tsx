import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { delegationsRpc } from "../shared/workflows";
import { Button, errorText, type Styles } from "./ui";
import { StatusIndicator } from "./status-indicator";
import { outcomeState } from "./status-model";

export function DelegatedTasks({ botId, styles, navigation }: { botId: string; styles: Styles; navigation: PluginScreenProps["navigation"] }) {
  const list = useRpc(delegationsRpc);
  const [expanded, setExpanded] = useState<string | null>(null);
  const query = useQuery({ queryKey: ["bots", "delegations", botId], queryFn: () => list({ botId }), refetchInterval: 10_000 });
  if (!query.data?.tasks.length && !query.error) return null;
  return <View style={{ gap: 8 }}>
    <Text style={styles.section}>Delegated tasks</Text>
    {query.error ? <Text style={styles.danger}>{errorText(query.error)}</Text> : null}
    {query.data?.tasks.map((task) => <View key={task.id} style={styles.panel}>
      <Text style={styles.title}>{task.title}</Text>
      <View style={styles.row}><StatusIndicator state={outcomeState(task.state)} colors={styles.colors} /><Text style={styles.small}>{task.state === "completed" ? "Turn finished; deliverable not verified" : task.state} · result {task.delivery}</Text></View>
      <View style={styles.row}>
        {task.agentId && navigation ? <Button label="Open task" kind="quiet" styles={styles} onPress={() => navigation.openAgent({ agentId: task.agentId! })} /> : null}
        <Button label={expanded === task.id ? "Hide details" : "Show details"} kind="quiet" styles={styles} onPress={() => setExpanded(expanded === task.id ? null : task.id)} />
      </View>
      {expanded === task.id ? <><Text selectable style={styles.body}>{task.prompt}</Text><Text selectable style={styles.body}>{task.result ?? "No confirmed result yet. Tasks and uncertain deliveries are never automatically replayed."}</Text></> : null}
    </View>)}
  </View>;
}
