import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Pressable, Text, View } from "react-native";
import type { Conversation } from "../shared/bots";
import { Badge, type Styles } from "./ui";

const STATUS: Record<Conversation["status"], string> = { initializing: "Starting", idle: "Idle", running: "Working", error: "Error", closed: "Closed" };

export function needsYouLabel(conversation: Conversation): string | null {
  if (conversation.needsYou === "permission") return "Waiting for your approval";
  if (conversation.needsYou === "error") return "Stopped with an error";
  return null;
}

export function ConversationList({ conversations, styles, theme, navigation, empty }: { conversations: Conversation[]; styles: Styles; theme: PluginScreenProps["theme"]; navigation: PluginScreenProps["navigation"]; empty: string }) {
  if (conversations.length === 0) return <Text style={styles.muted}>{empty}</Text>;
  const needsYou = conversations.filter((c) => c.needsYou);
  const rest = conversations.filter((c) => !c.needsYou);
  const row = (conversation: Conversation) => {
    const attention = needsYouLabel(conversation);
    const content = (
      <View style={[styles.card, { paddingVertical: 10 }]}>
        <View style={styles.spread}>
          <Text style={[styles.body, { flexShrink: 1 }]} numberOfLines={1}>
            {conversation.title || "Untitled conversation"}
          </Text>
          <Badge label={STATUS[conversation.status]} styles={styles} tone={conversation.status === "running" ? theme.colors.accent : undefined} />
        </View>
        {attention ? <Text style={conversation.needsYou === "error" ? styles.danger : styles.warning}>{attention}</Text> : null}
        <Text style={styles.muted}>Updated {new Date(conversation.updatedAt).toLocaleString()}</Text>
      </View>
    );
    if (!navigation) return <View key={conversation.agentId}>{content}</View>;
    return (
      <Pressable key={conversation.agentId} accessibilityRole="button" accessibilityLabel={`Open ${conversation.title || "conversation"}${attention ? `, ${attention}` : ""}`} onPress={() => navigation.openAgent({ agentId: conversation.agentId })}>
        {content}
      </Pressable>
    );
  };
  return (
    <View style={{ gap: 8 }}>
      {needsYou.length > 0 ? <Text style={styles.label}>Needs you</Text> : null}
      {needsYou.map(row)}
      {needsYou.length > 0 && rest.length > 0 ? <Text style={styles.label}>Other conversations</Text> : null}
      {rest.map(row)}
    </View>
  );
}
