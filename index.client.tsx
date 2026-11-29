import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { BotsAttention } from "./client/attention-block";
import { BotScreen } from "./client/bot-screen";
import { BotsScreen } from "./client/bots-screen";

export default function contribute(client: PluginClientContext) {
  const openScreen = (input: { screenId: string; params?: Record<string, string> }) => client.openScreen(input);
  const removers = [
    client.addScreen({ id: "bots", title: "Botwise", Component: (props: PluginScreenProps) => <BotsScreen {...props} openScreen={openScreen} /> }),
    client.addScreen({ id: "bot", title: "Bot", Component: (props: PluginScreenProps) => <BotScreen {...props} openScreen={openScreen} /> }),
    client.addSidebarHeaderItem({ id: "bots", title: "Bots that need you", Component: BotsAttention }),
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
