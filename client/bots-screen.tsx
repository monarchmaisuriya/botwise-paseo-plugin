import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon, Loading } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Pressable, ScrollView, Text, View } from "react-native";
import { type BotSummary, listBotsRpc, MAX_SCANNED_AGENTS } from "../shared/bots";
import { needsYouItems, NeedsYouCard, useLiveBots } from "./needs-you";
import { TemplateList } from "./new-bot-screen";
import { Button, errorText, Section, type Styles, useStyles } from "./ui";

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;

export function botStatusLine(summary: BotSummary): string {
  if (!summary.bot.enabled) return "Off";
  const open = summary.conversations.filter((conversation) => !conversation.archived);
  const needs = open.filter((conversation) => conversation.needsYou).length;
  const working = open.filter((conversation) => conversation.status === "running" && !conversation.needsYou).length;
  const parts = [needs ? `${needs} need${needs === 1 ? "s" : ""} you` : null, working ? `${working} working` : null, `${open.length} chat${open.length === 1 ? "" : "s"}`];
  return parts.filter(Boolean).join(" · ");
}

function BotRow({ summary, styles, onPress }: { summary: BotSummary; styles: Styles; onPress(): void }) {
  const { bot } = summary;
  const c = styles.colors;
  const needs = summary.conversations.some((conversation) => !conversation.archived && conversation.needsYou);
  const status = botStatusLine(summary);
  const folder = bot.cwd.split("/").filter(Boolean).pop() ?? bot.cwd;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Open ${bot.name}. ${status}`} onPress={onPress} style={(state) => ({ opacity: state.pressed ? 0.7 : 1 })}>
      <View style={[styles.listRow, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
        <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
          <Icon name="Bot" size={16} color={bot.enabled ? c.foreground : c.foregroundMuted} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={styles.spread}>
            <Text style={[styles.title, { flexShrink: 1 }, !bot.enabled && { color: c.foregroundMuted }]} numberOfLines={1}>
              {bot.name}
            </Text>
            <Text style={[styles.small, needs && { color: c.statusWarning, fontWeight: "600" }]} numberOfLines={1}>
              {status}
            </Text>
          </View>
          {bot.purpose ? (
            <Text style={styles.muted} numberOfLines={1}>
              {bot.purpose}
            </Text>
          ) : null}
          <Text style={styles.small} numberOfLines={1}>
            {bot.provider} · {bot.model} · {folder}
          </Text>
        </View>
        <Icon name="ChevronRight" size={16} color={c.foregroundMuted} />
      </View>
    </Pressable>
  );
}

// Home: what needs the owner across every bot first, then the bots themselves.
export function BotsScreen({ theme, layout, navigation, openScreen }: PluginScreenProps & { openScreen: OpenScreen }) {
  const styles = useStyles(theme, layout.compact);
  const listBots = useRpc(listBotsRpc);
  useLiveBots();
  const bots = useQuery({ queryKey: ["bots", "list"], queryFn: () => listBots({}), refetchInterval: 15_000 });
  const openBot = (botId: string) => openScreen({ screenId: "bot", params: { botId } });
  const newBot = (template?: string) => openScreen({ screenId: "new-bot", params: template ? { template } : {} });

  if (bots.isPending) return <Loading />;
  const summaries = bots.data?.bots ?? [];
  const items = needsYouItems(summaries.map((summary) => ({ botId: summary.bot.id, botName: summary.bot.name, conversations: summary.conversations })));

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.spread}>
        <Text accessibilityRole="header" style={styles.heading}>
          Bots
        </Text>
        {summaries.length > 0 ? <Button kind="primary" icon="Plus" label="New bot" styles={styles} onPress={() => newBot()} /> : null}
      </View>

      {bots.error ? (
        <View style={styles.panel}>
          <Text style={styles.danger}>Could not load bots: {errorText(bots.error)}</Text>
          <View style={styles.row}>
            <Button label="Try again" styles={styles} onPress={() => void bots.refetch()} />
          </View>
        </View>
      ) : null}

      {bots.data && summaries.length === 0 ? (
        <View style={styles.stack}>
          <Text style={styles.body}>A bot is a named job with its own instructions and memory. Every chat you start from it is a normal Paseo agent that already knows the job, and Botwise gathers what its chats need from you here.</Text>
          <Section title="Start from a template" styles={styles}>
            <TemplateList styles={styles} onPick={(id) => newBot(id)} />
          </Section>
        </View>
      ) : null}

      {items.length > 0 ? (
        <Section title="Needs you" count={items.length} styles={styles} live>
          {items.map((item) => (
            <NeedsYouCard key={item.conversation.agentId} item={item} styles={styles} navigation={navigation} showBot />
          ))}
        </Section>
      ) : null}

      {summaries.length > 0 ? (
        <Section title="Your bots" count={summaries.length} styles={styles}>
          {items.length === 0 ? <Text style={styles.muted}>Nothing needs you right now.</Text> : null}
          <View style={styles.list}>
            {summaries.map((summary) => (
              <BotRow key={summary.bot.id} summary={summary} styles={styles} onPress={() => openBot(summary.bot.id)} />
            ))}
          </View>
          {bots.data?.scanTruncated ? <Text style={styles.small}>Counts cover the newest {MAX_SCANNED_AGENTS.toLocaleString()} agents.</Text> : null}
        </Section>
      ) : null}
    </ScrollView>
  );
}
