// Bot settings, grouped as the owner thinks of them, with the words each section can be found by.
export type SettingsSectionId = "notifications" | "instructions" | "skills-tools" | "tidy" | "items" | "workers" | "look" | "remembered" | "who" | "pause" | "delete";

export const SETTINGS_GROUPS: Array<{ title: string; sections: Array<{ id: SettingsSectionId; words: string }> }> = [
  { title: "Knowledge", sections: [
    { id: "instructions", words: "instructions soul memory notes history undo topics" },
    { id: "skills-tools", words: "tools mcp servers apps connect integrations claude cursor import" },
    { id: "tidy", words: "tidy memory cleanup duplicates nightly" },
  ] },
  { title: "Work", sections: [
    { id: "workers", words: "workers worker mode fast auto follow up follow-up wake events" },
    { id: "look", words: "look around suggestions next steps read only" },
    { id: "items", words: "items stale quiet reminders" },
    { id: "notifications", words: "notifications needs you task complete failed alerts" },
  ] },
  { title: "Access", sections: [
    { id: "remembered", words: "remembered commands always allow approvals permissions" },
    { id: "who", words: "who can ask slack github jira people allow" },
  ] },
  { title: "Bot", sections: [
    { id: "pause", words: "pause resume stop" },
    { id: "delete", words: "delete remove trash" },
  ] },
];

// Groups and sections whose title or words contain every word of the query; everything when the query is empty.
export function filterSettings(query: string, titles: Record<SettingsSectionId, string>): typeof SETTINGS_GROUPS {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return SETTINGS_GROUPS;
  return SETTINGS_GROUPS.map((group) => ({
    ...group,
    sections: group.sections.filter((section) => {
      const text = `${group.title} ${titles[section.id]} ${section.words}`.toLowerCase();
      return words.every((word) => text.includes(word));
    }),
  })).filter((group) => group.sections.length);
}
