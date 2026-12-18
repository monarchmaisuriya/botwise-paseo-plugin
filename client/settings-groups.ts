// Bot settings, grouped as the owner thinks of them, with the words each section can be found by. Knowledge (what the
// bot knows and can use) has its own tab; Settings holds how it works and who reaches it.
export type SettingsSectionId = "notifications" | "instructions" | "skills" | "skills-tools" | "tidy" | "items" | "workers" | "look" | "remembered" | "who" | "connectors" | "pause" | "delete";
export type SettingsPage = "knowledge" | "settings";

type Group = { title: string; sections: Array<{ id: SettingsSectionId; icon: string; words: string }> };

export const KNOWLEDGE_GROUPS: Group[] = [
  { title: "Knowledge", sections: [
    { id: "instructions", icon: "ScrollText", words: "instructions soul memory notes history undo topics" },
    { id: "skills", icon: "Puzzle", words: "skills workflows import github" },
    { id: "skills-tools", icon: "Wrench", words: "tools mcp servers apps connect integrations claude cursor import" },
    { id: "tidy", icon: "Sparkles", words: "tidy memory cleanup duplicates nightly" },
  ] },
];

export const SETTINGS_GROUPS: Group[] = [
  { title: "Work", sections: [
    { id: "workers", icon: "Hammer", words: "workers worker mode fast auto follow up follow-up wake events" },
    { id: "look", icon: "Telescope", words: "look around suggestions next steps read only" },
    { id: "items", icon: "ListChecks", words: "items stale quiet reminders" },
    { id: "notifications", icon: "Bell", words: "notifications needs you task complete failed alerts" },
  ] },
  { title: "Access", sections: [
    { id: "remembered", icon: "ShieldCheck", words: "remembered commands always allow approvals permissions" },
    { id: "who", icon: "Users", words: "who can ask slack github jira people allow" },
    { id: "connectors", icon: "Plug", words: "connectors slack github jira inbound messages tokens" },
  ] },
  { title: "Bot", sections: [
    { id: "pause", icon: "Pause", words: "pause resume stop" },
    { id: "delete", icon: "Trash2", words: "delete remove trash" },
  ] },
];

export const groupsFor = (page: SettingsPage): Group[] => (page === "knowledge" ? KNOWLEDGE_GROUPS : SETTINGS_GROUPS);

// Groups and sections whose title or words contain every word of the query; everything when the query is empty.
export function filterSettings(query: string, titles: Partial<Record<SettingsSectionId, string>>, page: SettingsPage = "settings"): Group[] {
  const all = groupsFor(page);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return all;
  return all.map((group) => ({
    ...group,
    sections: group.sections.filter((section) => {
      const text = `${group.title} ${titles[section.id] ?? ""} ${section.words}`.toLowerCase();
      return words.every((word) => text.includes(word));
    }),
  })).filter((group) => group.sections.length);
}
