import type { PluginClientContext, PluginScreenProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { BotScreen } from "./client/bot-screen";
import { BotsScreen } from "./client/bots-screen";

function BotsItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="Bot" active={currentScreen !== null} onPress={() => openScreen({ screenId: "bots" })} />;
}

export default function contribute(client: PluginClientContext) {
  const openScreen = (input: { screenId: string; params?: Record<string, string> }) => client.openScreen(input);
  const removers = [
    client.addScreen({ id: "bots", title: "Botwise", Component: (props: PluginScreenProps) => <BotsScreen {...props} openScreen={openScreen} /> }),
    client.addScreen({ id: "bot", title: "Bot", Component: (props: PluginScreenProps) => <BotScreen {...props} openScreen={openScreen} /> }),
    client.addSidebarHeaderItem({ id: "bots", title: "Botwise", Component: BotsItem }),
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
