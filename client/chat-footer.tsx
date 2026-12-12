import { type PluginChatFooterItemProps, useAgent, useSubscription } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { attentionSubscription, type BotAttention } from "../shared/bots";
import { boundBotOf, chatFooterBot, FOOTER_INSET, turnInProgress } from "./chat-footer-model";
import { statusColor } from "./status-model";
import { fontScale } from "./font-scale";
import { FixedIcon as Icon } from "./ui";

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
  const bot = chatFooterBot(botId, bots);
  if (!bot) return null;
  const c = theme.colors;
  const font = fontScale(theme.fontSize);
  const tone = statusColor(c, bot.state);
  return (
    // In the same box as the other review cards at the end of a chat: thin border, a monochrome bot icon, the bot's name
    // and what it needs now, and a chevron at the right end. The status keeps its colour, as it carries the meaning.
    <View testID="botwise-chat-footer" style={FOOTER_INSET}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${bot.name}: ${bot.summary}. Open ${bot.name}`} onPress={() => openScreen({ screenId: "bot", params: { botId: bot.botId } })} hitSlop={6} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: layout.compact ? 40 : undefined, borderWidth: 1, borderColor: c.border, borderRadius: 10, padding: 12, backgroundColor: pressed ? c.surface1 : "transparent" })}>
        <Icon name="Bot" size={15} color={c.foregroundMuted} />
        <Text style={{ flex: 1, minWidth: 0, fontSize: font(13), color: c.foregroundMuted }} numberOfLines={1}>
          <Text style={{ color: c.foreground }}>{bot.name}</Text>
          {" · "}
          <Text style={{ color: tone }}>{bot.summary}</Text>
        </Text>
        <Icon name="ChevronRight" size={15} color={c.foregroundMuted} />
      </Pressable>
    </View>
  );
}
