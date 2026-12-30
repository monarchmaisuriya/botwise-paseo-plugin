import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { type BotSummary, DEFAULT_AVATAR_COLOR, DEFAULT_MASCOT, homeChatRpc, listBotsRpc, MAX_SCANNED_AGENTS } from "../shared/bots";
import { TEMPLATES } from "../shared/templates";
import { BotAvatar, templateAvatar } from "./avatar";
import { crewCard, crewOrder, gridColumns } from "./bots-grid-model";
import { botState } from "./status-model";
import { needsYouItems, NeedsYouCard, useLiveBots } from "./needs-you";
import { Button, errorText, FixedIcon, hovered, relativeTime, SectionHeader, Skeleton, type Styles, Tip, useStyles } from "./ui";

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;

function Count({ icon, value, label, styles, tone }: { icon: string; value: number; label: string; styles: Styles; tone?: string }) {
  const c = styles.colors;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }} accessibilityLabel={`${value} ${label}`}>
      <FixedIcon name={icon} size={13} color={value && tone ? tone : c.foregroundMuted} />
      <Text style={[styles.small, value && tone ? { color: tone, fontWeight: "600" } : null]}>{value}</Text>
    </View>
  );
}

// One bot as a card: its face and state, what it is for, three counts and a way to talk to it.
function CrewCard({ summary, styles, width, onOpen, navigation }: { summary: BotSummary; styles: Styles; width: number | `${number}%`; onOpen(): void; navigation: PluginScreenProps["navigation"] }) {
  const { bot } = summary;
  const c = styles.colors;
  const card = crewCard(summary);
  const homeChat = useRpc(homeChatRpc);
  const chat = useMutation({ mutationFn: () => homeChat({ botId: bot.id }), onSuccess: ({ agentId }) => navigation?.openAgent({ agentId }) });
  const latest = summary.conversations[0]?.updatedAt;
  const lineColor = card.state === "needs" ? c.statusWarning : card.state === "working" ? c.foreground : c.foregroundMuted;
  // The card is a box holding two separate controls, the body that opens the bot and the Chat button, so no button sits
  // inside another (which breaks keyboard focus and screen readers on web).
  return (
    <View style={[styles.card, { width, padding: 0, gap: 0, opacity: bot.enabled ? 1 : 0.7, overflow: "hidden" }, card.state === "needs" ? { borderColor: c.statusWarning } : null]}>
      <Tip styles={styles} tooltip={`Open ${bot.name}`} accessibilityRole="button" accessibilityLabel={`Open ${bot.name}. ${card.line}`} onPress={onOpen} style={(state) => [{ padding: 16, paddingBottom: 12, gap: 12 }, hovered(state) ? styles.hover : null]}>
        <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
          <BotAvatar avatar={bot.avatar} size={48} state={botState(bot.enabled, summary.conversations, summary.items.needsYou > 0, summary.items.working > 0, bot.unreadResult)} styles={styles} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={[styles.section, { fontSize: styles.font(16) }]} numberOfLines={1}>{bot.name}</Text>
            <Text style={[styles.small, { color: lineColor, fontWeight: card.state === "needs" ? "600" : "400" }]} numberOfLines={1}>
              {card.line}{bot.unreadResult ? (bot.unreadResult.failed ? " · unread failure" : " · unread result") : ""}
            </Text>
          </View>
        </View>
        <Text style={[styles.muted, { minHeight: styles.font(36) }]} numberOfLines={2}>{bot.purpose || "No purpose yet."}</Text>
      </Tip>
      <View style={[styles.spread, { borderTopWidth: 1, borderColor: c.border, paddingHorizontal: 16, paddingVertical: 8 }]}>
        <View style={{ flexDirection: "row", gap: 12, alignItems: "center", flexShrink: 1 }}>
          <Count icon="Hand" value={card.needs} label="need you" styles={styles} tone={c.statusWarning} />
          <Count icon="Activity" value={card.working} label="working" styles={styles} tone={c.foreground} />
          {card.automations === null ? null : <Count icon="CalendarClock" value={card.automations} label="automations on" styles={styles} />}
          {latest ? <Text style={styles.small} numberOfLines={1}>{relativeTime(latest)}</Text> : null}
        </View>
        {navigation ? <Button kind="quiet" size="small" icon="MessageSquare" label={chat.isPending ? "Opening…" : "Chat"} tooltip={`Open ${bot.name}'s Home Chat`} disabled={chat.isPending || (!bot.enabled && !bot.homeChatId)} styles={styles} onPress={() => chat.mutate()} /> : null}
      </View>
      {chat.error ? <Text style={[styles.danger, { paddingHorizontal: 16, paddingBottom: 8 }]}>{errorText(chat.error)}</Text> : null}
    </View>
  );
}

// Bots: what needs you across every bot first (approvals you can answer here), then your crew as cards.
export function BotsScreen({ theme, layout, navigation, openScreen }: PluginScreenProps & { openScreen: OpenScreen }) {
  const styles = useStyles(theme, layout.compact);
  const listBots = useRpc(listBotsRpc);
  const [width, setWidth] = useState(720);
  useLiveBots();
  const bots = useQuery({ queryKey: ["bots", "list"], queryFn: () => listBots({}), refetchInterval: 15_000 });
  const openBot = (botId: string) => openScreen({ screenId: "bot", params: { botId } });
  const c = styles.colors;
  const summaries = crewOrder(bots.data?.bots ?? []);
  const items = needsYouItems(summaries.map((summary) => ({ botId: summary.bot.id, botName: summary.bot.name, conversations: summary.conversations })));
  const columns = gridColumns(width, layout.compact);
  const gap = 12;
  const cardWidth = columns === 1 ? ("100%" as const) : Math.floor((width - gap * (columns - 1)) / columns);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { gap: 28 }]}>
      <View style={[styles.spread, { flexWrap: "wrap" }]}>
        <View style={{ gap: 2 }}>
          <Text accessibilityRole="header" style={[styles.heading, { fontSize: styles.font(22) }]}>Your bots</Text>
          <Text style={styles.muted}>{summaries.length ? `${summaries.length} bot${summaries.length === 1 ? "" : "s"} working on this computer` : "Teammates that work on this computer with your own agent"}</Text>
        </View>
        {summaries.length > 0 ? (
          <View style={styles.row}>
            <Button label="Teams & library" styles={styles} onPress={() => openScreen({ screenId: "crew" })} />
            <Button kind="secondary" icon="LayoutTemplate" label="Templates" styles={styles} onPress={() => openScreen({ screenId: "templates" })} />
            <Button kind="primary" icon="Plus" label="New bot" styles={styles} onPress={() => openScreen({ screenId: "new-bot" })} />
          </View>
        ) : null}
      </View>

      {bots.error ? (
        <View style={styles.banner}>
          <Text accessibilityRole="alert" style={styles.danger}>Couldn't load bots: {errorText(bots.error)}</Text>
          <Button kind="secondary" label="Try again" styles={styles} onPress={() => void bots.refetch()} />
        </View>
      ) : null}

      {bots.isPending ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap }}>
          {[0, 1, 2].map((index) => <View key={index} style={[styles.card, { width: cardWidth, height: 150 }]}><Skeleton styles={styles} lines={3} /></View>)}
        </View>
      ) : null}

      {bots.data && summaries.length === 0 ? (
        <View style={{ gap: 24 }}>
          <View style={[styles.emptyState, { borderStyle: "solid", backgroundColor: c.surface1, paddingVertical: 44 }]}>
            <BotAvatar avatar={{ mascot: DEFAULT_MASCOT, color: DEFAULT_AVATAR_COLOR }} size={72} styles={styles} />
            <Text style={[styles.heading, { textAlign: "center" }]}>Hire your first bot</Text>
            <Text style={[styles.muted, { textAlign: "center", maxWidth: 460 }]}>
              A bot takes jobs from its chat, Slack, GitHub, Jira, a schedule or a webhook, works on this computer with your own agent, and asks you here when it needs a decision.
            </Text>
            <View style={styles.row}>
              <Button kind="primary" icon="Plus" label="New bot" styles={styles} onPress={() => openScreen({ screenId: "new-bot" })} />
              <Button kind="secondary" icon="LayoutTemplate" label="Browse templates" styles={styles} onPress={() => openScreen({ screenId: "templates" })} />
            </View>
          </View>
          <View style={{ gap: 10 }}>
            <SectionHeader title="Start with one job" icon="Sparkles" styles={styles} />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
              {TEMPLATES.filter((template) => ["bug-investigation", "pr-review", "ci-failures", "meeting-prep"].includes(template.id)).map((template) => (
                <Tip key={template.id} styles={styles} tooltip={`Start from ${template.name}`} accessibilityRole="button" accessibilityLabel={`${template.name}. ${template.line}`} onPress={() => openScreen({ screenId: "templates", params: { template: template.id } })} style={(state) => [styles.card, { flexBasis: layout.compact ? "100%" : "47%", flexGrow: 1, flexDirection: "row", gap: 12, alignItems: "center" }, hovered(state) ? styles.cardHover : null]}>
                  <BotAvatar avatar={templateAvatar(template)} size={40} styles={styles} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={styles.title}>{template.name}</Text>
                    <Text style={styles.small} numberOfLines={2}>{template.line}</Text>
                  </View>
                </Tip>
              ))}
            </View>
          </View>
        </View>
      ) : null}

      {items.length > 0 ? (
        <View style={{ gap: 10 }}>
          <SectionHeader title="Needs you" count={items.length} icon="Hand" styles={styles} />
          {items.map((item) => <NeedsYouCard key={item.conversation.agentId} item={item} styles={styles} navigation={navigation} showBot />)}
        </View>
      ) : null}

      {summaries.length > 0 ? (
        <View style={{ gap: 10 }}>
          <SectionHeader title="Crew" count={summaries.length} icon="Users" styles={styles} />
          <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ flexDirection: "row", flexWrap: "wrap", gap }}>
            {summaries.map((summary) => <CrewCard key={summary.bot.id} summary={summary} styles={styles} width={cardWidth} onOpen={() => openBot(summary.bot.id)} navigation={navigation} />)}
          </View>
          {bots.data?.scanTruncated ? <Text style={styles.small}>Counts cover the newest {MAX_SCANNED_AGENTS.toLocaleString()} agents.</Text> : null}
        </View>
      ) : null}
    </ScrollView>
  );
}
