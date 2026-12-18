import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { homeChatRpc, homeRpc, acknowledgeResultRpc, patchBotRpc } from "../shared/bots";
import { BotAvatar } from "./avatar";
import { botNavigation, BOT_TABS, type BotSection, type BotTab, sectionTab } from "./bot-navigation";
import { botStats, botStatusWord, needsCount } from "./bot-overview-model";
import { ChatsTab } from "./chats-tab";
import { HomeTab } from "./home-tab";
import { ItemView } from "./item-view";
import { useLiveBots } from "./needs-you";
import { SettingsTab } from "./settings-tab";
import { ProposedChanges } from "./proposals";
import { DelegatedTasks } from "./delegations";
import { botState } from "./status-model";
import { Button, errorText, FixedIcon, NavTabs, Skeleton, StatTile, useStyles } from "./ui";

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;
type Props = PluginScreenProps & { openScreen: OpenScreen };

// A bot's page: who it is and what it is doing at a glance, then one row of tabs. Work keeps the legacy home route
// so existing item links still open in place.
export function BotScreen({ theme, layout, params, navigation, openScreen }: Props) {
  const styles = useStyles(theme, layout.compact);
  const botId = params.botId ?? "";
  const { tab, section, homeView } = botNavigation(params.tab, params.section);
  const itemNumber = params.item ? Number(params.item) : null;
  const home = useRpc(homeRpc);
  const homeChat = useRpc(homeChatRpc);
  const acknowledge = useRpc(acknowledgeResultRpc);
  const patchBot = useRpc(patchBotRpc);
  const cache = useQueryClient();
  useLiveBots();
  const data = useQuery({ queryKey: ["bots", "home", botId], queryFn: () => home({ botId }), enabled: botId !== "", refetchInterval: 10_000 });
  const chat = useMutation({ mutationFn: () => homeChat({ botId }), onSuccess: ({ agentId }) => { navigation?.openAgent({ agentId }); const result = data.data?.bot.unreadResult; if (navigation && result?.agentId === agentId) void acknowledge({ botId, resultId: result.id, agentId }); } });
  const toggle = useMutation({ mutationFn: (enabled: boolean) => patchBot({ botId, patch: { enabled } }), onSettled: () => void cache.invalidateQueries({ queryKey: ["bots"] }) });
  const go = (next: { tab?: BotTab; item?: number | null; section?: BotSection }) =>
    openScreen({ screenId: "bot", params: { botId, tab: next.section ? sectionTab(next.section) : next.tab ?? tab, ...(next.item ? { item: String(next.item) } : {}), ...(next.section ? { section: next.section } : {}) } });

  if (botId === "" || (data.error && /No bot with id/.test(errorText(data.error)))) {
    return (
      <View style={[styles.screen, styles.content]}>
        <View style={[styles.emptyState, { borderStyle: "solid" }]}>
          <FixedIcon name="Bot" size={28} color={styles.colors.foregroundMuted} />
          <Text style={styles.section}>This bot no longer exists</Text>
          <Text style={[styles.muted, { textAlign: "center" }]}>It may have been deleted on another device. Its chats stay in History.</Text>
          <Button kind="secondary" icon="ChevronLeft" label="Back to Bots" styles={styles} onPress={() => openScreen({ screenId: "bots" })} />
        </View>
      </View>
    );
  }
  if (data.isPending) {
    return (
      <View style={[styles.screen, styles.content, { gap: 20 }]}>
        <View style={{ flexDirection: "row", gap: 16, alignItems: "center" }}>
          <View style={[styles.skeleton, { width: 64, height: 64, borderRadius: 16 }]} />
          <View style={{ flex: 1 }}><Skeleton styles={styles} lines={2} height={16} /></View>
        </View>
        <Skeleton styles={styles} lines={5} />
      </View>
    );
  }
  if (data.error && !data.data) {
    return (
      <View style={[styles.screen, styles.content]}>
        <View style={styles.banner}>
          <Text accessibilityRole="alert" style={styles.danger}>Couldn't load this bot: {errorText(data.error)}</Text>
          <Button kind="secondary" label="Try again" styles={styles} onPress={() => void data.refetch()} />
        </View>
      </View>
    );
  }
  const d = data.data;
  const { bot } = d;
  const c = styles.colors;
  const stats = botStats(d);
  const status = botStatusWord(d);
  const needs = needsCount(d);
  const item = itemNumber ? d.items.find((candidate) => candidate.number === itemNumber) : null;
  const toneColor = status.tone === "warning" ? c.statusWarning : status.tone === "active" ? c.foreground : c.foregroundMuted;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { gap: 20 }]}>
      <View style={[styles.card, { padding: layout.compact ? 16 : 20, gap: 16 }]}>
        <View style={{ flexDirection: "row", alignItems: layout.compact ? "flex-start" : "center", gap: 16, flexWrap: layout.compact ? "wrap" : "nowrap" }}>
          <BotAvatar avatar={bot.avatar} size={layout.compact ? 56 : 72} state={botState(bot.enabled, d.conversations, d.items.some((entry) => entry.status === "needs_you"), d.items.some((entry) => entry.status === "working"), bot.unreadResult)} styles={styles} />
          <View style={{ flex: 1, minWidth: 180, gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <Text accessibilityRole="header" style={[styles.heading, { fontSize: styles.font(22) }]} numberOfLines={1}>{bot.name}</Text>
              <View style={styles.pill} accessibilityLabel={`Status: ${status.word}`}>
                <View style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: toneColor }} />
                <Text style={styles.pillText}>{status.word}</Text>
              </View>
            </View>
            <Text style={styles.body} numberOfLines={2}>{bot.purpose || "No purpose yet. Tell it what it is for in its first chat."}</Text>
            <Text style={styles.small} numberOfLines={1} selectable>{bot.provider} · {bot.model} · {bot.cwd}</Text>
          </View>
          <View style={[styles.row, { flexShrink: 0 }]}>
            {navigation ? <Button kind="primary" icon="MessageSquare" label={chat.isPending ? "Opening…" : "Chat"} disabled={chat.isPending || (!bot.enabled && !bot.homeChatId)} hint="Opens the bot's Home Chat" styles={styles} onPress={() => chat.mutate()} /> : null}
            <Button kind="secondary" icon={bot.enabled ? "Pause" : "Play"} label={toggle.isPending ? "Saving…" : bot.enabled ? "Pause" : "Resume"} tooltip={bot.enabled ? "Stop new chats, automations and background runs; open chats keep working" : "Turn the bot back on"} disabled={toggle.isPending} styles={styles} onPress={() => toggle.mutate(!bot.enabled)} />
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {stats.map((stat) => (
            <StatTile key={stat.id} label={stat.label} value={stat.value} styles={styles} tone={stat.attention ? c.statusWarning : undefined}
              hint={stat.id === "next" ? "Open Automations" : "Open Work"} onPress={() => go({ tab: stat.id === "next" ? "automations" : "home", item: null })} />
          ))}
        </View>
        {bot.unreadResult ? (
          <View style={[styles.banner, { flexDirection: "row", alignItems: "center", gap: 10 }]}>
            <FixedIcon name={bot.unreadResult.failed ? "CircleAlert" : "Inbox"} size={15} color={bot.unreadResult.failed ? c.statusDanger : c.accent} />
            <Text accessibilityLiveRegion="polite" style={[styles.body, { flex: 1 }]}>An unread {bot.unreadResult.failed ? "failure" : "result"} is waiting in its chat.</Text>
            {navigation ? <Button kind="quiet" size="small" label="Open" styles={styles} onPress={() => navigation.openAgent({ agentId: bot.unreadResult!.agentId })} /> : null}
          </View>
        ) : null}
        {chat.error ? <Text style={styles.danger}>{errorText(chat.error)}</Text> : null}
        {toggle.error ? <Text style={styles.danger}>{errorText(toggle.error)}</Text> : null}
      </View>

      {data.error ? <View style={styles.banner}>
        <Text accessibilityRole="alert" style={styles.danger}>Couldn't refresh this bot: {errorText(data.error)}. Showing the last loaded state; open drafts are kept.</Text>
        <Button kind="quiet" label="Try refresh again" styles={styles} onPress={() => void data.refetch()} />
      </View> : null}

      <NavTabs<BotTab> styles={styles} value={tab} onChange={(next) => go({ tab: next, item: null })} tabs={BOT_TABS.map((entry) => ({ ...entry, count: entry.id === "home" ? needs || undefined : undefined }))} />

      {tab === "home" && item ? <ItemView botId={bot.id} botName={bot.name} item={item} styles={styles} navigation={navigation} onBack={() => go({ tab: "home", item: null })} /> : null}
      {tab === "home" && itemNumber && !item ? (
        <View style={{ gap: 8 }}>
          <Text style={styles.muted}>Item #{itemNumber} is no longer here.</Text>
          <Button kind="secondary" icon="ChevronLeft" label="Work" styles={styles} onPress={() => go({ tab: "home", item: null })} />
        </View>
      ) : null}
      {tab === "home" && !itemNumber ? <ProposedChanges botId={bot.id} styles={styles} /> : null}
      <View style={((tab === "home" && !itemNumber) || tab === "automations") ? undefined : { display: "none" }}>
        <HomeTab key={bot.id} view={homeView} data={d} styles={styles} navigation={navigation} openItem={(number) => go({ tab: "home", item: number })} openSection={(target) => go({ section: target })} openAutomations={() => go({ tab: "automations" })} compact={layout.compact} />
      </View>
      {tab === "chats" ? <><DelegatedTasks botId={bot.id} styles={styles} navigation={navigation} /><ChatsTab data={d} styles={styles} navigation={navigation} /></> : null}
      {tab === "knowledge" ? <SettingsTab key="knowledge" page="knowledge" bot={bot} styles={styles} openScreen={openScreen} initialSection={section} /> : null}
      {tab === "settings" ? <SettingsTab key="settings" page="settings" bot={bot} styles={styles} openScreen={openScreen} conversations={d.conversations} navigation={navigation} initialSection={section} /> : null}
    </ScrollView>
  );
}
