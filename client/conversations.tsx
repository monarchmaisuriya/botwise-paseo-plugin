import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Conversation } from "../shared/bots";
import { relativeTime, StatusText, type Styles } from "./ui";

function Row({ conversation, styles, navigation }: { conversation: Conversation; styles: Styles; navigation: PluginScreenProps["navigation"] }) {
  const title = conversation.title || "Untitled conversation";
  const content = (
    <View style={styles.listRow}>
      <View style={styles.spread}>
        <Text style={[styles.title, { flexShrink: 1 }]} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.small} numberOfLines={1} accessibilityLabel={`Updated ${new Date(conversation.updatedAt).toLocaleString()}`}>
          {relativeTime(conversation.updatedAt)}
        </Text>
      </View>
      <View style={styles.row}>
        <StatusText conversation={conversation} styles={styles} />
        {conversation.source === "env" ? <Text style={styles.small}>· From outside</Text> : null}
        {conversation.archived ? <Text style={styles.small}>· Archived</Text> : null}
      </View>
    </View>
  );
  if (!navigation) return content;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Open ${title}`} onPress={() => navigation.openAgent({ agentId: conversation.agentId })} style={(state) => ({ opacity: state.pressed ? 0.7 : 1 })}>
      {content}
    </Pressable>
  );
}

// The bot's conversations, newest first. Archived ones fold away so the list shows current work.
export function ConversationList({ conversations, styles, navigation, empty }: { conversations: Conversation[]; styles: Styles; navigation: PluginScreenProps["navigation"]; empty: string }) {
  const [showArchived, setShowArchived] = useState(false);
  const open = conversations.filter((conversation) => !conversation.archived);
  const archived = conversations.filter((conversation) => conversation.archived);
  if (conversations.length === 0) return <Text style={styles.muted}>{empty}</Text>;
  return (
    <View>
      {open.length > 0 ? (
        <View style={styles.list}>
          {open.map((conversation) => (
            <Row key={conversation.agentId} conversation={conversation} styles={styles} navigation={navigation} />
          ))}
        </View>
      ) : (
        <Text style={styles.muted}>No open conversations.</Text>
      )}
      {archived.length > 0 ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showArchived }} onPress={() => setShowArchived(!showArchived)} style={{ paddingVertical: 10, minHeight: 36, justifyContent: "center" }}>
          <Text style={styles.muted}>{showArchived ? "Hide archived" : `Show ${archived.length} archived`}</Text>
        </Pressable>
      ) : null}
      {showArchived ? (
        <View style={styles.list}>
          {archived.map((conversation) => (
            <Row key={conversation.agentId} conversation={conversation} styles={styles} navigation={navigation} />
          ))}
        </View>
      ) : null}
    </View>
  );
}
