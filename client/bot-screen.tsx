import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Loading } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ScrollView, Text, View } from "react-native";
import { type HomeData, homeChatRpc, homeRpc, acknowledgeResultRpc } from "../shared/bots";
import { BotAvatar } from "./avatar";
import { botNavigation, BOT_CONFIGURATION_TABS, BOT_TABS, type BotTab } from "./bot-navigation";
import { ChatsTab } from "./chats-tab";
import { ConnectorsTab } from "./connectors-tab";
import { HomeTab } from "./home-tab";
import { ItemView } from "./item-view";
import { useLiveBots } from "./needs-you";
import { SettingsTab } from "./settings-tab";
import { SkillsTab } from "./skills-tab";
import { ProposedChanges } from "./proposals";
import { DelegatedTasks } from "./delegations";
import { botState } from "./status-model";
import { Button, Disclosure, errorText, Tabs, useStyles } from "./ui";

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;
type Props = PluginScreenProps & { openScreen: OpenScreen };

export function headerLine(data: HomeData): string {
  const needs = data.items.filter((item) => item.status === "needs_you").length + data.conversations.filter((c) => c.needsYou && !c.archived).length;
  const working = data.items.filter((item) => item.status === "working").length + data.conversations.filter((c) => c.status === "running" && !c.needsYou && !c.archived).length;
  if (!data.bot.enabled) return "Paused";
  const parts = [needs ? `${needs} needs you` : null, working ? `${working} working` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Idle";
}

// Work keeps the legacy home route so existing item links still open in place.
export function BotScreen({ theme, layout, params, navigation, openScreen }: Props) {
  const styles = useStyles(theme, layout.compact);
  const botId = params.botId ?? "";
  const { tab, primaryTab, configuration, homeView } = botNavigation(params.tab);
  const itemNumber = params.item ? Number(params.item) : null;
  const home = useRpc(homeRpc);
  const homeChat = useRpc(homeChatRpc);
  const acknowledge = useRpc(acknowledgeResultRpc);
  useLiveBots();
  const data = useQuery({ queryKey: ["bots", "home", botId], queryFn: () => home({ botId }), enabled: botId !== "", refetchInterval: 10_000 });
  const chat = useMutation({ mutationFn: () => homeChat({ botId }), onSuccess: ({ agentId }) => { navigation?.openAgent({ agentId }); const result = data.data?.bot.unreadResult; if (navigation && result?.agentId === agentId) void acknowledge({ botId, resultId: result.id, agentId }); } });
  const go = (next: { tab?: BotTab; item?: number | null }) =>
    openScreen({ screenId: "bot", params: { botId, tab: next.tab ?? tab, ...(next.item ? { item: String(next.item) } : {}) } });

  if (botId === "" || (data.error && /No bot with id/.test(errorText(data.error)))) {
    return (
      <View style={[styles.screen, styles.content]}>
        <Text style={styles.section}>This bot no longer exists</Text>
        <View style={styles.row}>
          <Button kind="secondary" icon="ChevronLeft" label="Back to Bots" styles={styles} onPress={() => openScreen({ screenId: "bots" })} />
        </View>
      </View>
    );
  }
  if (data.isPending) return <Loading />;
  if (data.error && !data.data) {
    return (
      <View style={[styles.screen, styles.content]}>
        <Text style={styles.danger}>Couldn't load this bot: {errorText(data.error)}</Text>
        <View style={styles.row}>
          <Button kind="secondary" label="Try again" styles={styles} onPress={() => void data.refetch()} />
        </View>
      </View>
    );
  }
  const d = data.data;
  const { bot } = d;
  const needs = d.items.filter((item) => item.status === "needs_you").length + d.conversations.filter((c) => c.needsYou && !c.archived).length;
  const item = itemNumber ? d.items.find((candidate) => candidate.number === itemNumber) : null;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { gap: 18 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <BotAvatar avatar={bot.avatar} size={layout.compact ? 48 : 56} state={botState(bot.enabled, d.conversations, d.items.some((item) => item.status === "needs_you"), d.items.some((item) => item.status === "working"), bot.unreadResult)} styles={styles} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text accessibilityRole="header" style={styles.heading} numberOfLines={1}>
            {bot.name}
          </Text>
          <Text style={[styles.muted, needs ? { color: styles.colors.statusWarning } : null]} numberOfLines={1}>
            {headerLine(d)}
          </Text>
        </View>
        {navigation ? <Button kind="primary" icon="MessageSquare" label={chat.isPending ? "Opening…" : "Chat"} disabled={chat.isPending || (!bot.enabled && !bot.homeChatId)} hint="Opens the bot's Home Chat" styles={styles} onPress={() => chat.mutate()} /> : null}
      </View>
      {bot.purpose ? <Text style={styles.body}>{bot.purpose}</Text> : null}
      {bot.unreadResult ? <Text accessibilityLiveRegion="polite" style={bot.unreadResult.failed ? styles.danger : styles.link}>Unread {bot.unreadResult.failed ? "failure" : "result"}: open its chat to review.</Text> : null}
      <Disclosure title="Details" styles={styles}>
        <Text style={styles.small} selectable>Runs on this computer · {bot.provider} · {bot.model}</Text>
        <Text style={styles.small} selectable>{bot.cwd}</Text>
      </Disclosure>
      {chat.error ? <Text style={styles.danger}>{errorText(chat.error)}</Text> : null}
      {data.error ? <View style={{ gap: 8 }}>
        <Text accessibilityRole="alert" style={styles.danger}>Couldn't refresh this bot: {errorText(data.error)}. Showing the last loaded state; open drafts are kept.</Text>
        <Button kind="quiet" label="Try refresh again" styles={styles} onPress={() => void data.refetch()} />
      </View> : null}

      <Tabs<BotTab>
        styles={styles}
        value={primaryTab}
        onChange={(next) => go({ tab: next, item: null })}
        tabs={BOT_TABS.map((entry) => ({ ...entry, count: entry.id === "home" ? needs || undefined : undefined }))}
      />

      {configuration ? <View style={{ gap: 6 }}>
        <Text style={styles.groupTitle}>Configuration</Text>
        <Tabs styles={styles} value={tab} onChange={(next) => go({ tab: next })} tabs={BOT_CONFIGURATION_TABS} />
      </View> : null}

      {tab === "home" && item ? <ItemView botId={bot.id} botName={bot.name} item={item} styles={styles} navigation={navigation} onBack={() => go({ tab: "home", item: null })} /> : null}
      {tab === "home" && itemNumber && !item ? (
        <View style={{ gap: 8 }}>
          <Text style={styles.muted}>Item #{itemNumber} is no longer here.</Text>
          <Button kind="secondary" icon="ChevronLeft" label="Work" styles={styles} onPress={() => go({ tab: "home", item: null })} />
        </View>
      ) : null}
      {tab === "home" && !itemNumber ? <ProposedChanges botId={bot.id} styles={styles} /> : null}
      <View style={((tab === "home" && !itemNumber) || tab === "automations") ? undefined : { display: "none" }}>
        <HomeTab key={bot.id} view={homeView} data={d} styles={styles} navigation={navigation} openItem={(number) => go({ tab: "home", item: number })} openSettings={() => go({ tab: "settings" })} openAutomations={() => go({ tab: "automations" })} compact={layout.compact} />
      </View>
      {tab === "chats" ? <><DelegatedTasks botId={bot.id} styles={styles} navigation={navigation} /><ChatsTab data={d} styles={styles} navigation={navigation} /></> : null}
      {tab === "skills" ? <SkillsTab botId={bot.id} styles={styles} /> : null}
      {tab === "connectors" ? <ConnectorsTab bot={bot} conversations={d.conversations} styles={styles} navigation={navigation} /> : null}
      {tab === "settings" ? <SettingsTab bot={bot} styles={styles} openScreen={openScreen} /> : null}
    </ScrollView>
  );
}
