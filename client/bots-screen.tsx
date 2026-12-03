import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon, Loading } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { ScrollView, Text, View } from "react-native";
import { type BotSummary, DEFAULT_AVATAR_COLOR, DEFAULT_MASCOT, listBotsRpc, MAX_SCANNED_AGENTS } from "../shared/bots";
import { TEMPLATES } from "../shared/templates";
import { BotAvatar, templateAvatar } from "./avatar";
import { botState } from "./status-model";
import { needsYouItems, NeedsYouCard, useLiveBots } from "./needs-you";
import { Button, errorText, FixedIcon, relativeTime, type Styles, Tip, useStyles } from "./ui";

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;

export function botStatusLine(summary: BotSummary): string {
  if (!summary.bot.enabled) return "Paused";
  const open = summary.conversations.filter((conversation) => !conversation.archived);
  const needs = open.filter((conversation) => conversation.needsYou).length;
  const working = open.filter((conversation) => conversation.status === "running" && !conversation.needsYou).length;
  const parts = [needs ? `${needs} needs you` : null, working ? `${working} working` : null];
  return parts.filter(Boolean).join(" · ") || summary.bot.purpose || "Idle";
}

function BotRow({ summary, styles, onPress }: { summary: BotSummary; styles: Styles; onPress(): void }) {
  const { bot } = summary;
  const c = styles.colors;
  const open = summary.conversations.filter((conversation) => !conversation.archived);
  const needs = open.some((conversation) => conversation.needsYou);
  const working = open.some((conversation) => conversation.status === "running");
  const latest = summary.conversations[0]?.updatedAt;
  const status = botStatusLine(summary);
  return (
    <Tip styles={styles} tooltip={`Open ${bot.name} · ${status}`} accessibilityRole="button" accessibilityLabel={`Open ${bot.name}. ${status}`} onPress={onPress} style={[styles.itemRow, { minHeight: 60, gap: 12 }]}>
      <BotAvatar avatar={bot.avatar} size={40} state={botState(bot.enabled, summary.conversations, summary.items.needsYou > 0, summary.items.working > 0, bot.unreadResult)} styles={styles} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={[styles.title, !bot.enabled && { color: c.foregroundMuted }]} numberOfLines={1}>
          {bot.name}
        </Text>
        <Text style={[styles.small, needs ? { color: c.statusWarning } : null]} numberOfLines={1}>
            {status}
            {bot.unreadResult ? (bot.unreadResult.failed ? " · Unread failure" : " · Unread result") : ""}
        </Text>
      </View>
      {latest ? <Text style={[styles.small, { flexShrink: 0 }]}>{relativeTime(latest)}</Text> : null}
      <FixedIcon name="ChevronRight" size={16} color={c.foregroundMuted} />
    </Tip>
  );
}

// Bots: what needs you across every bot first (approvals you can answer here), then your bots.
export function BotsScreen({ theme, layout, navigation, openScreen }: PluginScreenProps & { openScreen: OpenScreen }) {
  const styles = useStyles(theme, layout.compact);
  const listBots = useRpc(listBotsRpc);
  useLiveBots();
  const bots = useQuery({ queryKey: ["bots", "list"], queryFn: () => listBots({}), refetchInterval: 15_000 });
  const openBot = (botId: string) => openScreen({ screenId: "bot", params: { botId } });

  if (bots.isPending) return <Loading />;
  const summaries = bots.data?.bots ?? [];
  const items = needsYouItems(summaries.map((summary) => ({ botId: summary.bot.id, botName: summary.bot.name, conversations: summary.conversations })));
  const c = styles.colors;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.spread}>
        <Text accessibilityRole="header" style={styles.heading}>
          Bots
        </Text>
        {summaries.length > 0 ? (
          <View style={styles.row}>
            <Button kind="quiet" icon="LayoutTemplate" label="Templates" styles={styles} onPress={() => openScreen({ screenId: "templates" })} />
            <Button kind="primary" icon="Plus" label="New bot" styles={styles} onPress={() => openScreen({ screenId: "new-bot" })} />
          </View>
        ) : null}
      </View>

      {bots.error ? (
        <View style={styles.banner}>
          <Text style={styles.danger}>Couldn't load bots: {errorText(bots.error)}</Text>
          <Button kind="secondary" label="Try again" styles={styles} onPress={() => void bots.refetch()} />
        </View>
      ) : null}

      {bots.data && summaries.length === 0 ? (
        <View style={{ gap: 24 }}>
          <View style={[styles.emptyState, { borderStyle: "solid", backgroundColor: c.surface1 }]}>
            <BotAvatar avatar={{ mascot: DEFAULT_MASCOT, color: DEFAULT_AVATAR_COLOR }} size={64} styles={styles} />
            <Text style={styles.section}>Your AI teammate</Text>
            <Text style={[styles.muted, { textAlign: "center", maxWidth: 460 }]}>
              A bot takes jobs from its chat, Slack, GitHub, Jira or a schedule, works on this computer with your own agent, and waits for you here when it needs a decision.
            </Text>
            <View style={styles.row}>
              <Button kind="primary" icon="Plus" label="New bot" styles={styles} onPress={() => openScreen({ screenId: "new-bot" })} />
              <Button kind="secondary" icon="LayoutTemplate" label="Templates" styles={styles} onPress={() => openScreen({ screenId: "templates" })} />
            </View>
          </View>
          <View style={{ gap: 8 }}>
            <Text style={styles.groupTitle}>Start with one job</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
              {TEMPLATES.filter((template) => ["bug-investigation", "pr-review", "ci-failures", "meeting-prep"].includes(template.id)).map((template) => (
                <Tip key={template.id} styles={styles} tooltip={`Start from ${template.name}`} accessibilityRole="button" accessibilityLabel={`${template.name}. ${template.line}`} onPress={() => openScreen({ screenId: "templates", params: { template: template.id } })} style={[styles.card, { flexBasis: layout.compact ? "100%" : "47%", flexGrow: 1, flexDirection: "row", gap: 12, alignItems: "center" }]}>
                  <BotAvatar avatar={templateAvatar(template)} size={40} styles={styles} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={styles.title}>{template.name}</Text>
                    <Text style={styles.small} numberOfLines={2}>
                      {template.line}
                    </Text>
                  </View>
                </Tip>
              ))}
            </View>
          </View>
        </View>
      ) : null}

      {items.length > 0 ? (
        <View style={{ gap: 10 }}>
          <Text style={styles.groupTitle} accessibilityLiveRegion="polite">
            Needs you · {items.length}
          </Text>
          {items.map((item) => (
            <NeedsYouCard key={item.conversation.agentId} item={item} styles={styles} navigation={navigation} showBot />
          ))}
        </View>
      ) : null}

      {summaries.length > 0 ? (
        <View style={{ gap: 4 }}>
          <Text style={styles.groupTitle}>Your bots · {summaries.length}</Text>
          {summaries.map((summary) => (
            <BotRow key={summary.bot.id} summary={summary} styles={styles} onPress={() => openBot(summary.bot.id)} />
          ))}
          {bots.data?.scanTruncated ? <Text style={styles.small}>Counts cover the newest {MAX_SCANNED_AGENTS.toLocaleString()} agents.</Text> : null}
        </View>
      ) : null}
    </ScrollView>
  );
}
