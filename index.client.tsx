import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { BotsAttention } from "./client/attention-block";
import { BotScreen } from "./client/bot-screen";
import { BotsScreen } from "./client/bots-screen";
import { SidebarSettingsScreen } from "./client/sidebar-settings";

export default function contribute(client: PluginClientContext) {
  const openScreen = (input: { screenId: string; params?: Record<string, string> }) => client.openScreen(input);
  const removers = [
    client.addScreen({ id: "bots", title: "Botwise", Component: (props: PluginScreenProps) => <BotsScreen {...props} openScreen={openScreen} /> }),
    client.addScreen({ id: "bot", title: "Bot", Component: (props: PluginScreenProps) => <BotScreen {...props} openScreen={openScreen} /> }),
    client.addSidebarHeaderItem({ id: "bots", title: "Bots", Component: BotsAttention }),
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
      keywords: ["botwise", "bot", "bots", "role", "assistant"],
      context: "global",
      onSelect({ openScreen: open }) {
        open({ screenId: "bots" });
      },
    }),
  ];
  return () => {
    for (const remove of removers) remove();
  };
}
