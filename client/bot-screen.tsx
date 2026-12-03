import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Loading } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ScrollView, Text, View } from "react-native";
import { type HomeData, homeChatRpc, homeRpc, acknowledgeResultRpc } from "../shared/bots";
import { BotAvatar } from "./avatar";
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
import { Button, errorText, Tabs, useStyles } from "./ui";


const TABS = ["home", "chats", "skills", "connectors", "settings"] as const;
type Tab = (typeof TABS)[number];
const isTab = (value: string | undefined): value is Tab => (TABS as readonly string[]).includes(value ?? "");

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;
type Props = PluginScreenProps & { openScreen: OpenScreen };

export function headerLine(data: HomeData): string {
  const needs = data.items.filter((item) => item.status === "needs_you").length + data.conversations.filter((c) => c.needsYou && !c.archived).length;
  const working = data.items.filter((item) => item.status === "working").length + data.conversations.filter((c) => c.status === "running" && !c.needsYou && !c.archived).length;
  if (!data.bot.enabled) return "Paused";
  const parts = [needs ? `${needs} needs you` : null, working ? `${working} working` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Idle";
}

// A bot's page: picture, name and what needs you, then Home, Chats, Connectors
// and Settings. An item opens in place of Home (param `item`).
export function BotScreen({ theme, layout, params, navigation, openScreen }: Props) {
  const styles = useStyles(theme, layout.compact);
  const botId = params.botId ?? "";
  const tab: Tab = isTab(params.tab) ? params.tab : "home";
  const itemNumber = params.item ? Number(params.item) : null;
  const home = useRpc(homeRpc);
  const homeChat = useRpc(homeChatRpc);
  const acknowledge = useRpc(acknowledgeResultRpc);
  useLiveBots();
  const data = useQuery({ queryKey: ["bots", "home", botId], queryFn: () => home({ botId }), enabled: botId !== "", refetchInterval: 10_000 });
  const chat = useMutation({ mutationFn: () => homeChat({ botId }), onSuccess: ({ agentId }) => { navigation?.openAgent({ agentId }); const result = data.data?.bot.unreadResult; if (navigation && result?.agentId === agentId) void acknowledge({ botId, resultId: result.id, agentId }); } });
  const go = (next: { tab?: Tab; item?: number | null }) =>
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
  if (data.error) {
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
  const working = d.items.some((item) => item.status === "working") || d.conversations.some((c) => c.status === "running" && !c.archived);
  const item = itemNumber ? d.items.find((candidate) => candidate.number === itemNumber) : null;
  const folder = bot.cwd.split("/").filter(Boolean).slice(-2).join("/");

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
      <Text style={styles.small} numberOfLines={1} selectable>
        Runs on this computer · {bot.provider} · {bot.model} · {folder}
      </Text>
      {chat.error ? <Text style={styles.danger}>{errorText(chat.error)}</Text> : null}

      <Tabs
        styles={styles}
        value={tab}
        onChange={(next) => go({ tab: next, item: null })}
        tabs={[
          { id: "home", label: "Home", count: needs || undefined },
          { id: "chats", label: "Chats" },
          { id: "skills", label: "Skills" },
          { id: "connectors", label: "Connectors" },
          { id: "settings", label: "Settings" },
        ]}
      />

      {tab === "home" && item ? <ItemView botId={bot.id} botName={bot.name} item={item} styles={styles} navigation={navigation} onBack={() => go({ tab: "home", item: null })} /> : null}
      {tab === "home" && itemNumber && !item ? (
        <View style={{ gap: 8 }}>
          <Text style={styles.muted}>Item #{itemNumber} is no longer here.</Text>
          <Button kind="secondary" icon="ChevronLeft" label="Home" styles={styles} onPress={() => go({ tab: "home", item: null })} />
        </View>
      ) : null}
      {tab === "home" && !itemNumber ? <><ProposedChanges botId={bot.id} styles={styles} /><HomeTab data={d} styles={styles} navigation={navigation} openItem={(number) => go({ tab: "home", item: number })} openSettings={() => go({ tab: "settings" })} compact={layout.compact} /></> : null}
      {tab === "chats" ? <><DelegatedTasks botId={bot.id} styles={styles} navigation={navigation} /><ChatsTab data={d} styles={styles} navigation={navigation} /></> : null}
      {tab === "skills" ? <SkillsTab botId={bot.id} styles={styles} /> : null}
      {tab === "connectors" ? <ConnectorsTab bot={bot} conversations={d.conversations} styles={styles} navigation={navigation} /> : null}
      {tab === "settings" ? <SettingsTab bot={bot} styles={styles} openScreen={openScreen} /> : null}
    </ScrollView>
  );
}
