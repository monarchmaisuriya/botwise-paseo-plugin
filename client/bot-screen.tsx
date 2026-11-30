import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { copyText, Loading, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { type Bot, type Conversation, getBotRpc, type HubSource, hubTriggerRpc, removeBotRpc, saveBotRpc, startChatRpc } from "../shared/bots";
import { BotForm } from "./bot-form";
import { ConversationList } from "./conversations";
import { FileEditor } from "./file-editor";
import { needsYouItems, NeedsYouCard, useLiveBots } from "./needs-you";
import { Badge, Button, Chip, errorText, Section, type Styles, Tabs, useStyles } from "./ui";

const SOURCES: Array<{ id: HubSource; label: string }> = [
  { id: "slack", label: "Slack" },
  { id: "github", label: "GitHub" },
  { id: "linear", label: "Linear" },
  { id: "schedule", label: "Schedule" },
  { id: "webhook", label: "Webhook" },
];

const TABS = ["activity", "instructions", "memory", "triggers", "settings"] as const;
type Tab = (typeof TABS)[number];
const isTab = (value: string | undefined): value is Tab => (TABS as readonly string[]).includes(value ?? "");

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;
type Props = PluginScreenProps & { openScreen: OpenScreen };

function useSaveBot(bot: Bot) {
  const saveBot = useRpc(saveBotRpc);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => saveBot({ id: bot.id, name: bot.name, purpose: bot.purpose, provider: bot.provider, model: bot.model, modeId: bot.modeId, cwd: bot.cwd, enabled }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["bots"] }),
  });
}

function StartChat({ bot, styles, navigation }: { bot: Bot; styles: Styles; navigation: Props["navigation"] }) {
  const startChat = useRpc(startChatRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [prompt, setPrompt] = useState("");
  const chat = useMutation({
    mutationFn: () => startChat({ botId: bot.id, prompt }),
    onSuccess: async ({ agentId }) => {
      setPrompt("");
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
      if (navigation) navigation.openAgent({ agentId });
      else toast.show("Chat started. Open it from the agent list.", { variant: "success" });
    },
  });
  if (!bot.enabled) return <Text style={styles.muted}>{bot.name} is off. Turn it on in Settings to start chats.</Text>;
  return (
    <View style={[styles.panel, { gap: 10 }]}>
      <TextInput accessibilityLabel={`First message to ${bot.name}, optional`} style={[styles.input, { minHeight: 72, textAlignVertical: "top" }]} multiline value={prompt} onChangeText={setPrompt} placeholder={`What should ${bot.name} work on? Optional: you can also type in the chat.`} />
      <View style={styles.row}>
        <Button kind="primary" icon="MessageSquarePlus" label={chat.isPending ? "Starting..." : "Start chat"} disabled={chat.isPending} styles={styles} onPress={() => chat.mutate()} />
        {chat.error ? <Text style={styles.danger}>{errorText(chat.error)}</Text> : null}
      </View>
    </View>
  );
}

function Triggers({ bot, conversations, styles, navigation }: { bot: Bot; conversations: Conversation[]; styles: Styles; navigation: Props["navigation"] }) {
  const hubTrigger = useRpc(hubTriggerRpc);
  const toast = useToast();
  const [source, setSource] = useState<HubSource>("slack");
  const trigger = useQuery({ queryKey: ["bots", "trigger", bot.id, source], queryFn: () => hubTrigger({ botId: bot.id, source }) });
  const fromHub = conversations.filter((conversation) => conversation.source === "env");
  return (
    <View style={{ gap: 28 }}>
      <Section title="Reach it from Slack, GitHub, Linear or a schedule" styles={styles}>
        <Text style={styles.muted}>Paseo Hub delivers these events. Copy the trigger into your repository at the path shown, replace the REPLACE_WITH values, and deploy it with paseo hub deploy.</Text>
        <View accessibilityRole="radiogroup" style={styles.row}>
          {SOURCES.map((option) => (
            <Chip key={option.id} label={option.label} on={option.id === source} styles={styles} onPress={() => setSource(option.id)} />
          ))}
        </View>
        {trigger.error ? <Text style={styles.danger}>{errorText(trigger.error)}</Text> : null}
        {trigger.data ? (
          <View style={{ gap: 8 }}>
            <View style={styles.spread}>
              <Text style={styles.label} selectable>
                {trigger.data.fileName}
              </Text>
              <Button
                icon="Copy"
                label="Copy"
                styles={styles}
                onPress={() =>
                  void copyText(trigger.data.yaml).then(
                    () => toast.show("Trigger copied", { variant: "success" }),
                    (error: unknown) => toast.show(`Could not copy: ${errorText(error)}`, { variant: "error" }),
                  )
                }
              />
            </View>
            <Text selectable style={styles.code}>
              {trigger.data.yaml}
            </Text>
          </View>
        ) : null}
      </Section>
      <Section title="What Botwise enforces for Hub chats" styles={styles}>
        <Text style={styles.body}>Chats started by a trigger can read this bot's memory but cannot write it, so text from Slack, GitHub or Linear cannot change what later chats believe. Botwise enforces this; it does not rely on the bot obeying.</Text>
        <Text style={styles.muted}>Turning the bot off makes Paseo refuse new trigger chats. To stop events arriving at all, pause the trigger in Hub.</Text>
      </Section>
      <Section title="Chats started by triggers" count={fromHub.length} styles={styles}>
        <ConversationList conversations={fromHub} styles={styles} navigation={navigation} empty="None yet. They appear here once a deployed trigger fires." />
      </Section>
    </View>
  );
}

function Settings({ bot, styles, openScreen }: { bot: Bot; styles: Styles; openScreen: OpenScreen }) {
  const removeBot = useRpc(removeBotRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const toggle = useSaveBot(bot);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const remove = useMutation({
    mutationFn: () => removeBot({ botId: bot.id }),
    onSuccess: async ({ trashedTo }) => {
      toast.show(`Bot removed. Its files were moved to ${trashedTo}`, { variant: "success" });
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
      openScreen({ screenId: "bots" });
    },
  });
  return (
    <View style={{ gap: 28 }}>
      <Section title="Details" styles={styles}>
        <BotForm key={bot.updatedAt} bot={bot} styles={styles} onSaved={() => undefined} />
      </Section>
      <Section title={bot.enabled ? "On" : "Off"} styles={styles}>
        <Text style={styles.muted}>{bot.enabled ? "Turning it off blocks new chats, including Hub triggers. Open chats keep working." : "New chats and Hub triggers are refused until you turn it on."}</Text>
        <View style={styles.row}>
          <Button label={toggle.isPending ? "Saving..." : bot.enabled ? "Turn off" : "Turn on"} disabled={toggle.isPending} styles={styles} onPress={() => toggle.mutate(!bot.enabled)} />
        </View>
        {toggle.error ? <Text style={styles.danger}>{errorText(toggle.error)}</Text> : null}
      </Section>
      <Section title="Remove" styles={styles}>
        <Text style={styles.muted}>Moves the bot's folder to Botwise's trash folder. Its chats stay in Paseo but stop receiving its instructions.</Text>
        <View style={styles.row}>
          {confirmRemove ? (
            <>
              <Button kind="danger" label={remove.isPending ? "Removing..." : `Remove ${bot.name}`} disabled={remove.isPending} styles={styles} onPress={() => remove.mutate()} />
              <Button kind="quiet" label="Keep it" styles={styles} onPress={() => setConfirmRemove(false)} />
            </>
          ) : (
            <Button kind="danger" label="Remove..." styles={styles} onPress={() => setConfirmRemove(true)} />
          )}
        </View>
        {remove.error ? <Text style={styles.danger}>{errorText(remove.error)}</Text> : null}
      </Section>
    </View>
  );
}

export function BotScreen({ theme, layout, params, navigation, openScreen }: Props) {
  const styles = useStyles(theme, layout.compact);
  const botId = params.botId ?? "";
  const tab: Tab = isTab(params.tab) ? params.tab : "activity";
  const getBot = useRpc(getBotRpc);
  useLiveBots();
  const detail = useQuery({ queryKey: ["bots", "bot", botId], queryFn: () => getBot({ botId }), enabled: botId !== "", refetchInterval: 15_000 });
  const back = <Button kind="quiet" icon="ChevronLeft" label="Bots" styles={styles} onPress={() => openScreen({ screenId: "bots" })} />;

  if (botId === "" || (detail.error && /No bot with id/.test(errorText(detail.error)))) {
    return (
      <View style={[styles.screen, styles.content]}>
        <Text style={styles.section}>This bot no longer exists</Text>
        <View style={styles.row}>{back}</View>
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
          {back}
        </View>
      </View>
    );
  }
  const { bot, soul, memory, conversations, conversationsError } = detail.data;
  const items = needsYouItems([{ botId: bot.id, botName: bot.name, conversations }]);
  const fromHub = conversations.filter((conversation) => conversation.source === "env").length;
  const setTab = (next: Tab) => openScreen({ screenId: "bot", params: { botId, tab: next } });

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.stack}>
        <View style={styles.row}>{back}</View>
        <View style={styles.spread}>
          <View style={[styles.row, { flexShrink: 1 }]}>
            <Text accessibilityRole="header" style={styles.heading} numberOfLines={1}>
              {bot.name}
            </Text>
            {!bot.enabled ? <Badge label="Off" styles={styles} /> : null}
          </View>
        </View>
        {bot.purpose ? <Text style={styles.body}>{bot.purpose}</Text> : null}
        <Text style={styles.small} selectable>
          {bot.provider} · {bot.model}
          {bot.modeId ? ` · ${bot.modeId}` : ""} · {bot.cwd}
        </Text>
      </View>

      <Tabs
        styles={styles}
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "activity", label: "Activity", count: items.length || undefined },
          { id: "instructions", label: "Instructions" },
          { id: "memory", label: "Memory" },
          { id: "triggers", label: "Triggers", count: fromHub || undefined },
          { id: "settings", label: "Settings" },
        ]}
      />

      {tab === "activity" ? (
        <>
          <StartChat bot={bot} styles={styles} navigation={navigation} />
          {items.length > 0 ? (
            <Section title="Needs you" count={items.length} styles={styles} live>
              {items.map((item) => (
                <NeedsYouCard key={item.conversation.agentId} item={item} styles={styles} navigation={navigation} showBot={false} />
              ))}
            </Section>
          ) : null}
          <Section title="Conversations" count={conversations.filter((conversation) => !conversation.archived).length} styles={styles}>
            {conversationsError ? (
              <Text style={styles.danger}>Could not load conversations: {conversationsError}</Text>
            ) : (
              <ConversationList conversations={conversations} styles={styles} navigation={navigation} empty={`No conversations yet. Start one above, or pick ${bot.name} in any new chat's Bot menu.`} />
            )}
          </Section>
        </>
      ) : null}
      {tab === "instructions" ? <FileEditor botId={bot.id} kind="soul" file={soul} styles={styles} /> : null}
      {tab === "memory" ? <FileEditor botId={bot.id} kind="memory" file={memory} styles={styles} note="Chats started by Hub triggers can read memory but not write it." /> : null}
      {tab === "triggers" ? <Triggers bot={bot} conversations={conversations} styles={styles} navigation={navigation} /> : null}
      {tab === "settings" ? <Settings bot={bot} styles={styles} openScreen={openScreen} /> : null}
    </ScrollView>
  );
}
