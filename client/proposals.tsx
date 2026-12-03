import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { proposalsRpc, proposalActionRpc } from "../shared/workflows";
import { Button, errorText, type Styles } from "./ui";
import { proposalPreview } from "./proposal-preview";
import { StatusIndicator } from "./status-indicator";
import { outcomeState } from "./status-model";

export function ProposedChanges({ botId, styles }: { botId: string; styles: Styles }) {
  const list = useRpc(proposalsRpc);
  const act = useRpc(proposalActionRpc);
  const cache = useQueryClient();
  const [expanded, setExpanded] = useState<string | null>(null);
  const query = useQuery({ queryKey: ["bots", "proposals", botId], queryFn: () => list({ botId }), refetchInterval: 10_000 });
  const action = useMutation({ mutationFn: (input: { id: string; action: "approve" | "reject" }) => act({ botId, ...input }), onSuccess: () => cache.invalidateQueries({ queryKey: ["bots"] }) });
  const rows = query.data?.proposals.filter((row) => ["pending", "applying", "uncertain"].includes(row.state)) ?? [];
  if (!rows.length && !query.error) return null;
  return <View style={{ gap: 10 }}>
    <Text style={styles.section}>Changes to review</Text>
    {query.error ? <Text style={styles.danger}>{errorText(query.error)}</Text> : null}
    {rows.map((row) => <View key={row.id} style={styles.panel}>
      <View style={styles.spread}><Text style={[styles.title, { flex: 1 }]}>{row.title}</Text><View style={styles.row}><StatusIndicator state={outcomeState(row.state)} colors={styles.colors} /><Text style={styles.small}>{row.state === "pending" ? "Needs review" : row.state}</Text></View></View>
      {row.state !== "pending" ? <Text style={styles.small}>{row.result ?? "Application was interrupted. Inspect the target before proposing again."}</Text> : null}
      <Button label={expanded === row.id ? "Hide change" : "Review change"} kind="quiet" styles={styles} onPress={() => setExpanded(expanded === row.id ? null : row.id)} />
      {expanded === row.id ? <View style={{ gap: 8 }}>
        {row.before !== null ? <><Text style={styles.label}>Before</Text><Text selectable style={styles.code}>{row.before}</Text></> : <Text style={styles.small}>New record</Text>}
        {proposalPreview(row.change).map((field) => <View key={field.label} style={{ gap: 5 }}><Text style={styles.label}>{field.label}</Text><Text selectable style={styles.body}>{field.value}</Text></View>)}
        <Text style={styles.label}>Complete change record</Text><Text selectable style={styles.code}>{JSON.stringify(row.change, null, 2)}</Text>
      </View> : null}
      {row.state === "pending" ? <View style={styles.row}>
        <Button label="Approve change" styles={styles} disabled={expanded !== row.id || action.isPending} onPress={() => action.mutate({ id: row.id, action: "approve" })} />
        <Button label="Reject" kind="quiet" styles={styles} disabled={action.isPending} onPress={() => action.mutate({ id: row.id, action: "reject" })} />
      </View> : null}
    </View>)}
    {action.error ? <Text style={styles.danger}>{errorText(action.error)}</Text> : null}
  </View>;
}
