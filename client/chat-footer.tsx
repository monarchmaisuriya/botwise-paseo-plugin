import { type PluginChatFooterItemProps, useAgent, useSubscription } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { attentionSubscription, type BotAttention } from "../shared/bots";
import { BotAvatar } from "./avatar";
import { boundBotOf, chatFooterBot } from "./chat-footer-model";
import { statusColor } from "./status-model";
import { useStyles } from "./ui";

// At the end of a bot's chat: which bot it is, what it needs now, and the way to its screen. Other chats get nothing
// and open no subscription.
export function BotChatFooter(props: PluginChatFooterItemProps) {
  const botId = useAgent(props.agentId, (agent) => boundBotOf(agent.metadata));
  return botId ? <BoundBotFooter {...props} botId={botId} /> : null;
}

function BoundBotFooter({ botId, theme, layout, openScreen }: PluginChatFooterItemProps & { botId: string }) {
  const [bots, setBots] = useState<BotAttention[] | null>(null);
  useSubscription(attentionSubscription, {}, (event) => setBots(event.bots));
  const styles = useStyles(theme, layout.compact);
  const bot = chatFooterBot(botId, bots);
  if (!bot) return null;
  const c = theme.colors;
  const tone = statusColor(c, bot.state);
  return (
    <View testID="botwise-chat-footer" style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderTopWidth: 1, borderColor: c.border }}>
      <BotAvatar avatar={bot.avatar} size={24} state={bot.state} styles={styles} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: c.foreground, fontSize: 13, lineHeight: 18 }} numberOfLines={1}>{bot.name}</Text>
        <Text style={{ color: tone, fontSize: 12, lineHeight: 16 }} numberOfLines={1}>{bot.summary}</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${bot.name}`} onPress={() => openScreen({ screenId: "bot", params: { botId: bot.botId } })} style={({ pressed }) => ({ minHeight: layout.compact ? 40 : 28, justifyContent: "center", paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: c.border, backgroundColor: pressed ? c.surface2 : c.surface1 })}>
        <Text style={{ color: c.foreground, fontSize: 12 }}>Open bot</Text>
      </Pressable>
    </View>
  );
}
