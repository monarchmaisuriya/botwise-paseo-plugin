import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { homeRpc, listBotsRpc } from "../shared/bots";
import { proposalsRpc } from "../shared/workflows";
import { NeedsYouCard, needsYouItems, useLiveBots } from "./needs-you";
import { Button, errorText, type Styles } from "./ui";
import { inboxBotRows } from "./operations-inbox-model";

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;

export function OperationsInbox({ styles, navigation, openScreen }: { styles: Styles; navigation: PluginScreenProps["navigation"]; openScreen: OpenScreen }) {
  const list = useRpc(listBotsRpc);
  const home = useRpc(homeRpc);
  const proposals = useRpc(proposalsRpc);
  useLiveBots();
  const bots = useQuery({ queryKey: ["bots", "list"], queryFn: () => list({}), refetchInterval: 15_000 });
  const rows = bots.data?.bots ?? [];
  const detail = useQueries({ queries: rows.map(({ bot }) => ({ queryKey: ["bots", "inbox", bot.id], queryFn: async () => ({ home: await home({ botId: bot.id }), proposals: await proposals({ botId: bot.id }) }), refetchInterval: 15_000 })) });
  const requests = needsYouItems(rows.map(({ bot, conversations }) => ({ botId: bot.id, botName: bot.name, conversations })));
  const loaded = detail.flatMap((query) => query.data ? [query.data] : []);
  const { questions, changes, uncertain } = inboxBotRows(loaded);
  const errors = detail.flatMap((query, index) => query.error ? [`${rows[index].bot.name}: ${errorText(query.error)}`] : query.data?.home.conversationsError ? [`${rows[index].bot.name}: ${query.data.home.conversationsError}`] : []);
  const pending = bots.isPending || detail.some((query) => query.isPending);
  return <View style={{ gap: 20 }}>
    <View style={{ gap: 6 }}><Text style={styles.section}>Needs your attention</Text><Text style={styles.muted}>Decisions first. Suggestions and bot setup stay with each bot.</Text></View>
    {bots.error ? <View style={styles.banner}><Text style={styles.danger}>Could not read bot decisions: {errorText(bots.error)}</Text><Button label="Refresh decisions" styles={styles} onPress={() => void bots.refetch()} /></View> : null}
    {errors.map((message) => <Text key={message} accessibilityRole="alert" style={styles.danger}>Some decisions could not be checked. {message}</Text>)}
    {pending ? <Text style={styles.muted}>Checking bot decisions…</Text> : null}
    {requests.map((item) => <NeedsYouCard key={item.conversation.agentId} item={item} styles={styles} navigation={navigation} showBot />)}
    {questions.map(({ bot, item }) => <View key={`${bot.id}:${item.number}`} style={styles.listRow}><Text style={styles.small}>{bot.name} · Question</Text><Text style={styles.title}>{item.title}</Text><Text style={styles.body}>{item.questions.find((question) => question.answer === null)?.text ?? "Open this item to review what it needs."}</Text><View style={styles.row}><Button label="Review question" kind="secondary" styles={styles} onPress={() => openScreen({ screenId: "bot", params: { botId: bot.id, tab: "home", item: String(item.number) } })} /></View></View>)}
    {changes.map(({ bot, proposal }) => <View key={proposal.id} style={styles.listRow}><Text style={styles.small}>{bot.name} · {proposal.state === "pending" ? "Proposed change" : "Inspect change application"}</Text><Text style={styles.title}>{proposal.title}</Text>{proposal.result ? <Text style={styles.warning}>{proposal.result}</Text> : null}<View style={styles.row}><Button label="Review complete change" styles={styles} onPress={() => openScreen({ screenId: "bot", params: { botId: bot.id, tab: "home" } })} /></View></View>)}
    {uncertain.map(({ home: data }) => <View key={data.bot.id} style={styles.banner}><Text style={styles.warning}>{data.bot.name}: initial chat handoff needs inspection</Text><Text style={styles.muted}>The first prompt may have run. Inspect the recorded chat before allowing new prompts.</Text><View style={styles.row}><Button label="Inspect handoff" styles={styles} onPress={() => openScreen({ screenId: "bot", params: { botId: data.bot.id, tab: "home" } })} /></View></View>)}
    {!pending && !bots.error && !errors.length && !requests.length && !questions.length && !changes.length && !uncertain.length ? <View style={{ paddingVertical: 20, gap: 8 }}><Text style={styles.title}>No bot decisions waiting</Text><Text style={styles.muted}>Open Bots to chat or configure a specialist. Workflow decisions appear alongside these requests.</Text></View> : null}
  </View>;
}
