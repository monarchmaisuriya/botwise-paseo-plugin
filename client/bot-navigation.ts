import type { AutomationView } from "../shared/bots";

// One row of tabs. Knowledge holds what the bot knows and can use (instructions, memory, skills, tools); Settings
// holds how it behaves and who reaches it.
export const BOT_TABS = [
  { id: "home", label: "Work", icon: "LayoutList" },
  { id: "chats", label: "Chats", icon: "MessagesSquare" },
  { id: "automations", label: "Automations", icon: "CalendarClock" },
  { id: "knowledge", label: "Knowledge", icon: "BookOpen" },
  { id: "settings", label: "Settings", icon: "Settings" },
] as const;

export type BotTab = (typeof BOT_TABS)[number]["id"];
// A section of Knowledge or Settings a link can open directly, and the tab it lives on.
const SECTIONS = { "skills-tools": "knowledge", skills: "knowledge", tidy: "knowledge", connectors: "settings", look: "settings" } as const;
export type BotSection = keyof typeof SECTIONS;

// Older routes: skills was its own tab, connectors too.
const LEGACY: Record<string, { tab: BotTab; section: BotSection }> = { skills: { tab: "knowledge", section: "skills" }, connectors: { tab: "settings", section: "connectors" } };

export function botTab(value: string | undefined): BotTab {
  return LEGACY[value ?? ""]?.tab ?? BOT_TABS.find((tab) => tab.id === value)?.id ?? "home";
}

// The tab and section a route opens. A section only counts on the tab that holds it.
export function botNavigation(value: string | undefined, sectionParam?: string): { tab: BotTab; section: BotSection | null; homeView: "work" | "automations" } {
  const tab = botTab(value);
  const named = sectionParam && sectionParam in SECTIONS && SECTIONS[sectionParam as BotSection] === tab ? (sectionParam as BotSection) : null;
  return { tab, section: LEGACY[value ?? ""]?.section ?? named, homeView: tab === "automations" ? "automations" : "work" };
}

export const sectionTab = (section: BotSection): BotTab => SECTIONS[section];

export function uncertainAutomationCount(automations: Pick<AutomationView, "runs">[]): number {
  return automations.filter((automation) => automation.runs.some((run) => !run.acknowledgedAt && (run.outcome === "unknown" || run.delivery === "uncertain"))).length;
}
