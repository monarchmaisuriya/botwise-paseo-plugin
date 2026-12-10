import { type PluginChatFooterItemProps, useAgent, useSubscription } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { attentionSubscription, type BotAttention } from "../shared/bots";
import { BotAvatar } from "./avatar";
import { boundBotOf, chatFooterBot, turnInProgress } from "./chat-footer-model";
import { statusColor } from "./status-model";
import { useStyles } from "./ui";

// At the end of a bot's chat, once its turn has finished: which bot it is, what it needs now, and the way to its screen. Other chats get nothing
// and open no subscription.
export function BotChatFooter(props: PluginChatFooterItemProps) {
  const botId = useAgent(props.agentId, (agent) => boundBotOf(agent.metadata));
  const status = useAgent(props.agentId, (agent) => agent.status);
  return botId && !turnInProgress(status) ? <BoundBotFooter {...props} botId={botId} /> : null;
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
    // Drawn like Paseo's own step rows (the same left inset, one line, space above, no rule or card), so it never runs
    // into the row before it.
    <View testID="botwise-chat-footer" style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 12, paddingLeft: 12, paddingRight: 4, minHeight: 32 }}>
      <BotAvatar avatar={bot.avatar} size={18} state={bot.state} styles={styles} />
      <Text style={{ flex: 1, minWidth: 0, fontSize: 14 }} numberOfLines={1}>
        <Text style={{ color: c.foreground }}>{bot.name}</Text>
        <Text style={{ color: tone }}>{` · ${bot.summary}`}</Text>
      </Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${bot.name}`} onPress={() => openScreen({ screenId: "bot", params: { botId: bot.botId } })} hitSlop={6} style={({ pressed }) => ({ minHeight: layout.compact ? 40 : 28, justifyContent: "center", paddingHorizontal: 8, borderRadius: 6, backgroundColor: pressed ? c.surface2 : "transparent" })}>
        <Text style={{ color: c.foreground, fontSize: 14 }}>Open bot</Text>
      </Pressable>
    </View>
  );
}
