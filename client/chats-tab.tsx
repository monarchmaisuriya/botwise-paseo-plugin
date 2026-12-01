import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Conversation, HomeData } from "../shared/bots";
import { relativeTime, StatusText, type Styles } from "./ui";

const SHOWN = 8;

// The bot's chats, newest first, Home Chat on top, each with the workers it started under it.
export function ChatsTab({ data, styles, navigation }: { data: HomeData; styles: Styles; navigation: PluginScreenProps["navigation"] }) {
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
      <Pressable
        key={conversation.agentId}
        accessibilityRole="button"
        accessibilityLabel={`Open ${title}`}
        disabled={!navigation}
        onPress={() => navigation?.openAgent({ agentId: conversation.agentId })}
        style={(state) => [styles.itemRow, kind === "worker" ? { paddingLeft: 30 } : null, (state as { hovered?: boolean }).hovered ? { backgroundColor: c.surface1 } : null]}
      >
        <Icon name={icon} size={14} color={c.foregroundMuted} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <View style={styles.row}>
            <StatusText conversation={conversation} styles={styles} />
            {conversation.source === "env" ? <Text style={styles.small}>· From Hub</Text> : null}
            {kind === "worker" ? <Text style={styles.small}>· Worker</Text> : null}
          </View>
        </View>
        <Text style={styles.small}>{relativeTime(conversation.updatedAt)}</Text>
      </Pressable>
    );
  };

  if (all.length === 0) {
    return (
      <View style={styles.emptyState}>
        <Text style={styles.section}>No chats yet</Text>
        <Text style={[styles.muted, { textAlign: "center" }]}>Chats you start with {data.bot.name}, and the workers it starts for code work, show here.</Text>
      </View>
    );
  }
  return (
    <View style={{ gap: 4 }}>
      {data.conversationsError ? <Text style={styles.danger}>Couldn't load chats: {data.conversationsError}</Text> : null}
      {home ? [row(home, "home"), ...workersOf(home).map((worker) => row(worker, "worker"))] : null}
      {shown.flatMap((conversation) => [row(conversation, "chat"), ...workersOf(conversation).map((worker) => row(worker, "worker"))])}
      {rest.length > shown.length ? (
        <Pressable accessibilityRole="button" onPress={() => setShowAll(true)} style={styles.moreRow}>
          <Text style={styles.link}>Show {rest.length - shown.length} more</Text>
        </Pressable>
      ) : null}
      {archived.length ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showArchived }} onPress={() => setShowArchived(!showArchived)} style={styles.moreRow}>
          <Text style={styles.link}>{showArchived ? "Hide older" : `Show ${archived.length} older`}</Text>
        </Pressable>
      ) : null}
      {showArchived ? archived.flatMap((conversation) => [row(conversation, "chat"), ...workersOf(conversation).map((worker) => row(worker, "worker"))]) : null}
      {workers.filter((worker) => !placed.has(worker.agentId)).map((worker) => row(worker, "worker"))}
    </View>
  );
}
