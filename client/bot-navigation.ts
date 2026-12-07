import type { AutomationView } from "../shared/bots";

export const BOT_TABS = [
  { id: "home", label: "Work" },
  { id: "chats", label: "Chats" },
  { id: "automations", label: "Automations" },
  { id: "settings", label: "Settings" },
] as const;

export const BOT_CONFIGURATION_TABS = [
  { id: "settings", label: "General" },
  { id: "skills", label: "Skills" },
  { id: "connectors", label: "Connectors" },
] as const;

export type BotTab = (typeof BOT_TABS)[number]["id"] | (typeof BOT_CONFIGURATION_TABS)[number]["id"];

export function botTab(value: string | undefined): BotTab {
  return [...BOT_TABS, ...BOT_CONFIGURATION_TABS].find((tab) => tab.id === value)?.id ?? "home";
}

export function botNavigation(value: string | undefined): { tab: BotTab; primaryTab: BotTab; configuration: boolean; homeView: "work" | "automations" } {
  const tab = botTab(value);
  const configuration = tab === "settings" || tab === "skills" || tab === "connectors";
  return { tab, primaryTab: configuration ? "settings" : tab, configuration, homeView: tab === "automations" ? "automations" : "work" };
}

export function uncertainAutomationCount(automations: Pick<AutomationView, "runs">[]): number {
  return automations.filter((automation) => automation.runs.some((run) => !run.acknowledgedAt && (run.outcome === "unknown" || run.delivery === "uncertain"))).length;
}
