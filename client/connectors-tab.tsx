import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { copyText, Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type Bot, type Conversation, type HubSource, hubTriggerRpc } from "../shared/bots";
import { ConversationList } from "./conversations";
import { Button, errorText, type Styles } from "./ui";

const CONNECTORS: Array<{ id: HubSource; name: string; icon: string; ask: (bot: Bot) => string; starts: string }> = [
  { id: "slack", name: "Slack", icon: "Slack", ask: (bot) => `Mention the Hub Slack app in a channel it is in, and ${bot.name} gets the message.`, starts: "A mention in the channels you list" },
  { id: "github", name: "GitHub", icon: "Github", ask: () => 'Comment "@bot" on an issue or pull request in the repo you set.', starts: "Issue and pull request comments" },
  { id: "linear", name: "Linear", icon: "SquareKanban", ask: () => "Comment on a Linear issue as one of the people you list.", starts: "New comments" },
  { id: "schedule", name: "Schedule", icon: "CalendarClock", ask: () => "Runs on its own at the times you set.", starts: "A recurrence rule" },
  { id: "webhook", name: "Webhook", icon: "Webhook", ask: () => "Any tool or script calls the Hub webhook URL.", starts: "Each call" },
];

// Where people reach the bot. Orca connects Slack, GitHub and Linear through Orca Cloud; in Paseo that is Paseo
// Hub, which starts a chat with this bot from a trigger file you deploy.
export function ConnectorsTab({ bot, conversations, styles, navigation }: { bot: Bot; conversations: Conversation[]; styles: Styles; navigation: PluginScreenProps["navigation"] }) {
  const hubTrigger = useRpc(hubTriggerRpc);
  const toast = useToast();
  const [open, setOpen] = useState<HubSource | null>(null);
  const trigger = useQuery({ queryKey: ["bots", "trigger", bot.id, open], queryFn: () => hubTrigger({ botId: bot.id, source: open! }), enabled: open !== null });
  const fromHub = conversations.filter((conversation) => conversation.source === "env");
  const c = styles.colors;

  return (
    <View style={{ gap: 22 }}>
      <Text style={styles.muted}>People reach {bot.name} through Paseo Hub. Pick a place, copy its trigger into your repository at the path shown, fill in the REPLACE_WITH values and deploy it with paseo hub deploy.</Text>
      <View style={{ gap: 8 }}>
        {CONNECTORS.map((connector) => {
          const expanded = open === connector.id;
          return (
            <View key={connector.id} style={[styles.card, expanded ? { borderColor: c.accent } : null]}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={`${connector.name}. ${expanded ? "Hide" : "Set up"}`} onPress={() => setOpen(expanded ? null : connector.id)} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
                  <Icon name={connector.icon} size={16} color={c.foreground} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={styles.title}>{connector.name}</Text>
                  <Text style={styles.small} numberOfLines={2}>
                    How to ask: {connector.ask(bot)}
                  </Text>
                </View>
                <Text style={styles.link}>{expanded ? "Hide" : "Set up"}</Text>
              </Pressable>
              {expanded ? (
                <View style={{ gap: 8, marginTop: 6 }}>
                  <Text style={styles.small}>Starts a chat on: {connector.starts}.</Text>
                  {trigger.isPending ? <Text style={styles.muted}>Writing the trigger…</Text> : null}
                  {trigger.error ? <Text style={styles.danger}>{errorText(trigger.error)}</Text> : null}
                  {trigger.data ? (
                    <>
                      <View style={styles.spread}>
                        <Text style={styles.label} selectable>
                          {trigger.data.fileName}
                        </Text>
                        <Button
                          kind="secondary"
                          size="small"
                          icon="Copy"
                          label="Copy trigger"
                          styles={styles}
                          onPress={() =>
                            void copyText(trigger.data.yaml).then(
                              () => toast.show("Trigger copied", { variant: "success" }),
                              (error: unknown) => toast.show(`Couldn't copy: ${errorText(error)}`, { variant: "error" }),
                            )
                          }
                        />
                      </View>
                      <Text selectable style={styles.code}>
                        {trigger.data.yaml}
                      </Text>
                    </>
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })}
      </View>

      <View style={{ gap: 6 }}>
        <Text style={styles.groupTitle}>What Botwise enforces for these chats</Text>
        <Text style={styles.body}>A chat started by a trigger reads {bot.name}'s memory but cannot change it, cannot start workers and cannot create automations. It can only track its work in items. Botwise enforces this; it does not rely on the bot obeying.</Text>
        <Text style={styles.small}>Pausing the bot makes Paseo refuse new trigger chats. To stop events arriving at all, pause the trigger in Hub.</Text>
      </View>

      <View style={{ gap: 8 }}>
        <Text style={styles.groupTitle}>Chats started by triggers · {fromHub.length}</Text>
        <ConversationList conversations={fromHub} styles={styles} navigation={navigation} empty="None yet. They show here once a deployed trigger fires." />
      </View>
    </View>
  );
}
