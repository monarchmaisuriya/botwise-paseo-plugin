import { CrewScreen } from "./client/crew";
import { learnRpc, specialistSource } from "./shared/crew";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { BotsAttention } from "./client/attention-block";
import { BotChatsSection, OpenChatScreen } from "./client/bot-chats";
import { BotScreen } from "./client/bot-screen";
import { BotChatFooter } from "./client/chat-footer";
import { OperationsScreen } from "./client/operations-screen";
import { ComposerBotPicker } from "./client/composer-picker";
import { NewBotScreen, TemplatesScreen } from "./client/new-bot-screen";
import { SlackSettingsScreen } from "./client/connectors-tab";
import { SidebarSettingsScreen } from "./client/sidebar-settings";
import { WorkspaceBotBadge } from "./client/workspace-badge";
import { ChatQuestionCard } from "./client/question-card";
import { QUESTION_CARD, questionCardOf, questionCardSchema } from "./shared/chat-cards";

export default function contribute(client: PluginClientContext) {
  const openScreen = (input: { screenId: string; params?: Record<string, string> }) => client.openScreen(input);
  const removers = [
    client.addScreen({ id: "crew", title: "Teams & library", Component: (props: PluginScreenProps) => <CrewScreen {...props} go={openScreen} /> }),
    client.addScreen({ id: "bots", title: "Botwise", Component: (props: PluginScreenProps) => <OperationsScreen {...props} openScreen={openScreen} /> }),
    client.addScreen({ id: "bot", title: "Bot", Component: (props: PluginScreenProps) => <BotScreen {...props} openScreen={openScreen} /> }),
    client.addScreen({ id: "new-bot", title: "New bot", Component: (props: PluginScreenProps) => <NewBotScreen {...props} openScreen={openScreen} /> }),
    client.addScreen({ id: "templates", title: "Bot templates", Component: (props: PluginScreenProps) => <TemplatesScreen {...props} openScreen={openScreen} /> }),
    client.addScreen({ id: "open-chat", title: "Bot chat", Component: (props: PluginScreenProps) => <OpenChatScreen {...props} openScreen={openScreen} /> }),
    // A bot's item question shows as an answerable card where it asked.
    client.addTimelineTransformer({ id: "item-questions", query: { itemType: "tool_call" }, transform({ item }) {
      const card = questionCardOf(item);
      return card ? { items: [{ type: "plugin", ...QUESTION_CARD, data: card }] } : undefined;
    } }),
    client.addTimelineRenderer({ ...QUESTION_CARD, schema: questionCardSchema, Component: ChatQuestionCard }),
    client.addSidebarHeaderItem({ id: "bots", title: "Botwise", Component: BotsAttention }),
    client.addSidebarHeaderItem({ id: "chats", title: "Bots", Component: BotChatsSection }),
    client.addSettingsScreen({ id: "slack", title: "Slack", icon: "MessagesSquare", Component: SlackSettingsScreen }),
    client.addSettingsScreen({ id: "sidebar", title: "Sidebar", icon: "PanelLeft", Component: SidebarSettingsScreen }),
    client.addCommandCenterItem({
      id: "sidebar-settings",
      title: "Botwise: choose which bots the sidebar shows",
      icon: "PanelLeft",
      keywords: ["botwise", "bots", "sidebar", "all bots", "needs you", "attention"],
      context: "global",
      onSelect({ openSettings }) {
        openSettings("sidebar");
      },
    }),
    client.addCommandCenterItem({
      id: "open-bots",
      title: "Open Botwise",
      icon: "Bot",
      keywords: ["botwise", "bot", "bots", "role", "assistant", "needs you", "approvals"],
      context: "global",
      onSelect({ openScreen: open }) {
        open({ screenId: "bots" });
      },
    }),
    client.addCommandCenterItem({
      id: "templates",
      title: "Botwise: browse bot templates",
      icon: "LayoutTemplate",
      keywords: ["botwise", "bot", "template", "pull request review", "ci failures", "standup"],
      context: "global",
      onSelect({ openScreen: open }) {
        open({ screenId: "templates" });
      },
    }),
    client.addCommandCenterItem({
      id: "new-bot",
      title: "Botwise: new bot",
      icon: "Plus",
      keywords: ["botwise", "bot", "create", "template"],
      context: "global",
      onSelect({ openScreen: open }) {
        open({ screenId: "new-bot" });
      },
    }),
  ];
  // Apps older than these contribution points lack the methods; Botwise works without them.
  if (client.addAttachmentSource) removers.push(client.addAttachmentSource(specialistSource));
  if (client.addSlashCommand) removers.push(client.addSlashCommand({
    name: "learn", description: "Propose a private Skill from completed bot work", argumentHint: "[focus]", context: "agent",
    async onSubmit({ agent, args, rpc }) { await rpc(learnRpc, { agentId: agent.id, focus: args }); },
  }));
  if (typeof client.addComposerItem === "function") removers.push(client.addComposerItem({ id: "bot", Component: ComposerBotPicker }));
  if (typeof client.addWorkspaceRowBadgeItem === "function") removers.push(client.addWorkspaceRowBadgeItem({ id: "bot", title: "Bot", icon: "Bot", Component: WorkspaceBotBadge }));
  if (client.addChatFooterItem) removers.push(client.addChatFooterItem({ id: "bot", Component: BotChatFooter }));
  return () => {
    for (const remove of removers) remove();
  };
}
