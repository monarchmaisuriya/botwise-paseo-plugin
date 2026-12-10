import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { BotsAttention } from "./client/attention-block";
import { BotChatsSection, OpenChatScreen } from "./client/bot-chats";
import { BotScreen } from "./client/bot-screen";
import { BotChatFooter } from "./client/chat-footer";
import { OperationsScreen } from "./client/operations-screen";
import { ComposerBotPicker } from "./client/composer-picker";
import { NewBotScreen, TemplatesScreen } from "./client/new-bot-screen";
import { SidebarSettingsScreen } from "./client/sidebar-settings";
import { WorkspaceBotBadge } from "./client/workspace-badge";

export default function contribute(client: PluginClientContext) {
  const openScreen = (input: { screenId: string; params?: Record<string, string> }) => client.openScreen(input);
  const removers = [
    client.addScreen({ id: "bots", title: "Botwise", Component: (props: PluginScreenProps) => <OperationsScreen {...props} openScreen={openScreen} /> }),
    client.addScreen({ id: "bot", title: "Bot", Component: (props: PluginScreenProps) => <BotScreen {...props} openScreen={openScreen} /> }),
    client.addScreen({ id: "new-bot", title: "New bot", Component: (props: PluginScreenProps) => <NewBotScreen {...props} openScreen={openScreen} /> }),
    client.addScreen({ id: "templates", title: "Bot templates", Component: (props: PluginScreenProps) => <TemplatesScreen {...props} openScreen={openScreen} /> }),
    client.addScreen({ id: "open-chat", title: "Bot chat", Component: (props: PluginScreenProps) => <OpenChatScreen {...props} openScreen={openScreen} /> }),
    client.addSidebarHeaderItem({ id: "bots", title: "Botwise", Component: BotsAttention }),
    client.addSidebarHeaderItem({ id: "chats", title: "Bots", Component: BotChatsSection }),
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
  if (typeof client.addComposerItem === "function") removers.push(client.addComposerItem({ id: "bot", Component: ComposerBotPicker }));
  if (typeof client.addWorkspaceRowBadgeItem === "function") removers.push(client.addWorkspaceRowBadgeItem({ id: "bot", title: "Bot", icon: "Bot", Component: WorkspaceBotBadge }));
  if (client.addChatFooterItem) removers.push(client.addChatFooterItem({ id: "bot", Component: BotChatFooter }));
  return () => {
    for (const remove of removers) remove();
  };
}
