import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { copyText, Loading, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { getBotRpc, type HubSource, hubTriggerRpc, removeBotRpc, saveBotRpc, startChatRpc } from "../shared/bots";
import { BotForm } from "./bot-form";
import { ConversationList } from "./conversations";
import { FileEditor } from "./file-editor";
import { Badge, Button, Chip, errorText, useStyles } from "./ui";

const SOURCES: Array<{ id: HubSource; label: string }> = [
  { id: "slack", label: "Slack" },
  { id: "github", label: "GitHub" },
  { id: "linear", label: "Linear" },
  { id: "schedule", label: "Schedule" },
  { id: "webhook", label: "Webhook" },
];

type Props = PluginScreenProps & { openScreen(input: { screenId: string; params?: Record<string, string> }): void };

export function BotScreen({ theme, layout, params, navigation, openScreen }: Props) {
  const styles = useStyles(theme, layout.compact);
  const botId = params.botId ?? "";
  const getBot = useRpc(getBotRpc);
  const saveBot = useRpc(saveBotRpc);
  const removeBot = useRpc(removeBotRpc);
  const startChat = useRpc(startChatRpc);
  const hubTrigger = useRpc(hubTriggerRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const detail = useQuery({ queryKey: ["bots", "bot", botId], queryFn: () => getBot({ botId }), enabled: botId !== "" });
  const [editing, setEditing] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [source, setSource] = useState<HubSource>("slack");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["bots"] });

  const chat = useMutation({
    mutationFn: () => startChat({ botId, prompt }),
    onSuccess: async ({ agentId }) => {
      setPrompt("");
      await refresh();
      if (navigation) navigation.openAgent({ agentId });
      else toast.show("Chat started. Open it from the agent list.", { variant: "success" });
    },
  });
  const toggle = useMutation({
    mutationFn: async () => {
      const bot = detail.data!.bot;
      return saveBot({ id: bot.id, name: bot.name, purpose: bot.purpose, provider: bot.provider, model: bot.model, modeId: bot.modeId, cwd: bot.cwd, enabled: !bot.enabled });
    },
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => removeBot({ botId }),
    onSuccess: async ({ trashedTo }) => {
      toast.show(`Bot removed. Its files were moved to ${trashedTo}`, { variant: "success" });
      await refresh();
      openScreen({ screenId: "bots" });
    },
  });
  const trigger = useQuery({ queryKey: ["bots", "trigger", botId, source], queryFn: () => hubTrigger({ botId, source }), enabled: botId !== "" });

  if (botId === "" || (detail.error && /No bot with id/.test(errorText(detail.error)))) {
    return (
      <View style={[styles.screen, styles.content]}>
        <Text style={styles.section}>This bot no longer exists</Text>
        <View style={styles.row}>
          <Button label="Back to bots" styles={styles} onPress={() => openScreen({ screenId: "bots" })} />
        </View>
      </View>
    );
  }
  if (detail.isPending) return <Loading />;
  if (detail.error) {
    return (
      <View style={[styles.screen, styles.content]}>
        <Text style={styles.danger}>Could not load this bot: {errorText(detail.error)}</Text>
        <View style={styles.row}>
          <Button label="Try again" styles={styles} onPress={() => void detail.refetch()} />
        </View>
      </View>
    );
  }
  const { bot, soul, memory, conversations, conversationsError } = detail.data;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.spread}>
        <View style={[styles.row, { flexShrink: 1 }]}>
          <Text accessibilityRole="header" style={styles.heading}>
            {bot.name}
          </Text>
          {!bot.enabled ? <Badge label="Off" styles={styles} /> : null}
        </View>
        <Button label="All bots" styles={styles} onPress={() => openScreen({ screenId: "bots" })} />
      </View>
      {bot.purpose ? <Text style={styles.body}>{bot.purpose}</Text> : null}
      <Text style={styles.muted}>
        {bot.provider}/{bot.model}
        {bot.modeId ? ` (${bot.modeId})` : ""} in {bot.cwd}
      </Text>

      {editing ? (
        <BotForm bot={bot} styles={styles} onCancel={() => setEditing(false)} onSaved={() => setEditing(false)} />
      ) : (
        <View style={styles.card}>
          <Text style={styles.section}>Start a chat</Text>
          {bot.enabled ? (
            <>
              <TextInput accessibilityLabel="First message, optional" style={[styles.input, { minHeight: 64, textAlignVertical: "top" }]} multiline value={prompt} onChangeText={setPrompt} placeholder="What should it work on? You can also leave this empty and type in the chat." />
              <View style={styles.row}>
                <Button kind="primary" label={chat.isPending ? "Starting..." : "Start chat"} disabled={chat.isPending} styles={styles} onPress={() => chat.mutate()} />
              </View>
              {chat.error ? <Text style={styles.danger}>{errorText(chat.error)}</Text> : null}
            </>
          ) : (
            <Text style={styles.muted}>Turn the bot on to start a chat.</Text>
          )}
          <View style={styles.row}>
            <Button label="Edit bot" styles={styles} onPress={() => setEditing(true)} />
            <Button label={bot.enabled ? "Turn off" : "Turn on"} hint={bot.enabled ? "Blocks new conversations; existing ones keep working" : undefined} disabled={toggle.isPending} styles={styles} onPress={() => toggle.mutate()} />
          </View>
          {toggle.error ? <Text style={styles.danger}>{errorText(toggle.error)}</Text> : null}
        </View>
      )}

      <View style={{ gap: 8 }}>
        <View style={styles.spread}>
          <Text style={styles.section}>Conversations</Text>
          <Button label="Refresh" styles={styles} onPress={() => void detail.refetch()} />
        </View>
        {conversationsError ? <Text style={styles.danger}>Could not load conversations: {conversationsError}</Text> : <ConversationList conversations={conversations} styles={styles} theme={theme} navigation={navigation} empty="No conversations yet. Start a chat above." />}
      </View>

      <View style={styles.card}>
        <FileEditor botId={bot.id} kind="soul" file={soul} styles={styles} />
      </View>
      <View style={styles.card}>
        <FileEditor botId={bot.id} kind="memory" file={memory} styles={styles} />
      </View>
      <Text style={styles.muted}>Changes to instructions and memory reach a conversation the next time it starts or reopens. Chats started from Hub can read memory but not write it.</Text>

      <View style={styles.card}>
        <Text style={styles.section}>Reach it from Slack, GitHub, Linear or a schedule</Text>
        <Text style={styles.muted}>Paseo Hub delivers these events. Copy this trigger into your repository at the path shown, replace the REPLACE_WITH values, and deploy it with paseo hub deploy. Turning this bot off does not pause Hub triggers; pause them in Hub.</Text>
        <View accessibilityRole="radiogroup" style={styles.row}>
          {SOURCES.map((option) => (
            <Chip key={option.id} label={option.label} on={option.id === source} styles={styles} onPress={() => setSource(option.id)} />
          ))}
        </View>
        {trigger.error ? <Text style={styles.danger}>{errorText(trigger.error)}</Text> : null}
        {trigger.data ? (
          <>
            <Text style={styles.label}>{trigger.data.fileName}</Text>
            <Text selectable style={styles.code}>
              {trigger.data.yaml}
            </Text>
            <View style={styles.row}>
              <Button
                label="Copy trigger"
                styles={styles}
                onPress={() =>
                  void copyText(trigger.data.yaml).then(
                    () => toast.show("Trigger copied", { variant: "success" }),
                    (error: unknown) => toast.show(`Could not copy: ${errorText(error)}`, { variant: "error" }),
                  )
                }
              />
            </View>
          </>
        ) : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Remove bot</Text>
        <Text style={styles.muted}>Moves its folder to the plugin's trash folder. Its conversations stay in Paseo but stop receiving its instructions.</Text>
        <View style={styles.row}>
          {confirmRemove ? (
            <>
              <Button kind="primary" label={remove.isPending ? "Removing..." : `Remove ${bot.name}`} disabled={remove.isPending} styles={styles} onPress={() => remove.mutate()} />
              <Button label="Keep it" styles={styles} onPress={() => setConfirmRemove(false)} />
            </>
          ) : (
            <Button label="Remove..." styles={styles} onPress={() => setConfirmRemove(true)} />
          )}
        </View>
        {remove.error ? <Text style={styles.danger}>{errorText(remove.error)}</Text> : null}
      </View>
    </ScrollView>
  );
}
