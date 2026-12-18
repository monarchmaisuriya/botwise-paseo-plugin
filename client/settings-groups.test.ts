import { describe, expect, it } from "vitest";
import { filterSettings, KNOWLEDGE_GROUPS, SETTINGS_GROUPS, type SettingsSectionId } from "./settings-groups";

const ids = (groups: typeof SETTINGS_GROUPS) => groups.flatMap((group) => group.sections.map((section) => section.id));
const titles = Object.fromEntries([...ids(SETTINGS_GROUPS), ...ids(KNOWLEDGE_GROUPS)].map((id) => [id, id])) as Record<SettingsSectionId, string>;

describe("settings search", () => {
  it("shows every group for an empty query", () => {
    expect(filterSettings("  ", titles)).toBe(SETTINGS_GROUPS);
    expect(filterSettings("", titles, "knowledge")).toBe(KNOWLEDGE_GROUPS);
  });
  it("finds sections by the words owners use, on the right page", () => {
    expect(ids(filterSettings("mcp", titles, "knowledge"))).toEqual(["skills-tools"]);
    expect(ids(filterSettings("always allow", titles))).toEqual(["remembered"]);
    expect(filterSettings("slack", titles).map((group) => group.title)).toEqual(["Access"]);
    expect(ids(filterSettings("slack", titles))).toEqual(["who", "connectors"]);
  });
  it("returns no groups when nothing matches", () => {
    expect(filterSettings("zebra", titles)).toEqual([]);
  });
  it("lists each section once across both pages, each with an icon", () => {
    const all = [...ids(SETTINGS_GROUPS), ...ids(KNOWLEDGE_GROUPS)];
    expect(new Set(all).size).toBe(all.length);
    expect([...SETTINGS_GROUPS, ...KNOWLEDGE_GROUPS].flatMap((group) => group.sections).every((section) => section.icon.length > 0)).toBe(true);
  });
});
