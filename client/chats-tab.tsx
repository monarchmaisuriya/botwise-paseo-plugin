import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";

import { useState } from "react";
import { Text, View } from "react-native";
import type { Conversation, HomeData } from "../shared/bots";
import { acknowledgeResultRpc } from "../shared/bots";
import { FixedIcon, relativeTime, SectionHeader, StatusText, type Styles, Tip } from "./ui";

const SHOWN = 8;

// The bot's chats, newest first, Home Chat on top, each with the workers it started under it.
export function ChatsTab({ data, styles, navigation }: { data: HomeData; styles: Styles; navigation: PluginScreenProps["navigation"] }) {
  const acknowledge = useRpc(acknowledgeResultRpc);
  const [showAll, setShowAll] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const workerIds = new Set(data.items.flatMap((item) => item.links.filter((link) => link.kind === "worker").map((link) => link.ref)));
  const all = data.conversations;
  const workers = all.filter((conversation) => workerIds.has(conversation.agentId));
  const chats = all.filter((conversation) => !workerIds.has(conversation.agentId));
  const home = chats.find((conversation) => conversation.agentId === data.bot.homeChatId);
  const rest = chats.filter((conversation) => conversation !== home && !conversation.archived);
  const archived = chats.filter((conversation) => conversation !== home && conversation.archived);
  const shown = showAll ? rest : rest.slice(0, SHOWN);
  // Each worker shows once, under the chat whose item started it; workers whose chat is not listed show at the end.
  const placed = new Set<string>();
  const workersOf = (chat: Conversation) => {
    const linked = new Set(data.items.filter((item) => item.chatId === chat.agentId).flatMap((item) => item.links.filter((link) => link.kind === "worker").map((link) => link.ref)));
    return workers.filter((worker) => {
      if (!linked.has(worker.agentId) || placed.has(worker.agentId)) return false;
      placed.add(worker.agentId);
      return true;
    });
  };
  const c = styles.colors;

  const row = (conversation: Conversation, kind: "home" | "chat" | "worker") => {
    const title = kind === "home" ? "Home Chat" : conversation.title || "New chat";
    const icon = kind === "worker" ? "GitBranch" : kind === "home" ? "House" : conversation.source === "env" ? "Webhook" : "MessageSquare";
    return (
      <Tip
        key={conversation.agentId}
        styles={styles}
        tooltip={navigation ? `Open ${title}` : "This app can't open chats from here"}
        accessibilityRole="button"
        accessibilityLabel={`Open ${title}`}
        accessibilityState={{ disabled: !navigation }}
        disabled={!navigation}
        onPress={() => { navigation?.openAgent({ agentId: conversation.agentId }); const result = data.bot.unreadResult; if (navigation && result?.agentId === conversation.agentId) void acknowledge({ botId: data.bot.id, resultId: result.id, agentId: conversation.agentId }); }}
        style={[styles.itemRow, kind === "worker" ? { paddingLeft: 30 } : null, kind === "home" ? { minHeight: 56 } : null]}
      >
        <View style={{ width: kind === "home" ? 32 : 24, height: kind === "home" ? 32 : 24, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: kind === "home" ? c.surface2 : "transparent" }}>
          <FixedIcon name={icon} size={kind === "home" ? 16 : 14} color={kind === "home" ? c.foreground : c.foregroundMuted} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <View style={styles.row}>
            <StatusText conversation={conversation} styles={styles} />
            {conversation.source === "env" ? <Text style={styles.small}>· From outside</Text> : null}
            {kind === "worker" ? <Text style={styles.small}>· Worker</Text> : null}
            {data.bot.unreadResult?.agentId === conversation.agentId ? <Text style={styles.link}>· Unread result</Text> : null}
          </View>
        </View>
        <Text style={[styles.small, { flexShrink: 0 }]}>{relativeTime(conversation.updatedAt)}</Text>
      </Tip>
    );
  };

  if (all.length === 0) {
    return (
      <View style={styles.emptyState}>
        <FixedIcon name="MessagesSquare" size={28} color={c.foregroundMuted} />
        <Text style={styles.section}>No chats yet</Text>
        <Text style={[styles.muted, { textAlign: "center" }]}>Chats you start with {data.bot.name}, and the workers it starts for code work, show here.</Text>
      </View>
    );
  }
  return (
    <View style={{ gap: 16 }}>
      {data.conversationsError ? <Text style={styles.danger}>Couldn't load chats: {data.conversationsError}</Text> : null}
      {home ? <View style={[styles.card, { padding: 4, gap: 0 }]}>{[row(home, "home"), ...workersOf(home).map((worker) => row(worker, "worker"))]}</View> : null}
      {shown.length ? <View style={{ gap: 4 }}>
        <SectionHeader title="Other chats" count={rest.length} icon="MessagesSquare" styles={styles} />
        <View style={[styles.card, { padding: 4, gap: 0 }]}>
      {shown.flatMap((conversation) => [row(conversation, "chat"), ...workersOf(conversation).map((worker) => row(worker, "worker"))])}
        </View>
      </View> : null}
      {rest.length > shown.length ? (
        <Tip styles={styles} accessibilityRole="button" accessibilityLabel={`Show ${rest.length - shown.length} more chats`} onPress={() => setShowAll(true)} style={styles.moreRow}>
          <Text style={styles.link}>Show {rest.length - shown.length} more</Text>
        </Tip>
      ) : null}
      {archived.length ? (
        <Tip styles={styles} accessibilityRole="button" accessibilityLabel={showArchived ? "Hide archived chats" : `Show ${archived.length} archived chats`} accessibilityState={{ expanded: showArchived }} onPress={() => setShowArchived(!showArchived)} style={styles.moreRow}>
          <Text style={styles.link}>{showArchived ? "Hide archived" : `Show ${archived.length} archived`}</Text>
        </Tip>
      ) : null}
      {showArchived ? archived.flatMap((conversation) => [row(conversation, "chat"), ...workersOf(conversation).map((worker) => row(worker, "worker"))]) : null}
      {workers.filter((worker) => !placed.has(worker.agentId)).map((worker) => row(worker, "worker"))}
    </View>
  );
}
