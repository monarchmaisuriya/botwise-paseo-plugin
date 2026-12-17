import { describe, expect, it } from "vitest";
import { filterSettings, SETTINGS_GROUPS, type SettingsSectionId } from "./settings-groups";

const titles = Object.fromEntries(SETTINGS_GROUPS.flatMap((group) => group.sections.map((section) => [section.id, section.id]))) as Record<SettingsSectionId, string>;

describe("settings search", () => {
  it("shows every group for an empty query", () => {
    expect(filterSettings("  ", titles)).toBe(SETTINGS_GROUPS);
  });
  it("finds sections by the words owners use", () => {
    expect(filterSettings("mcp", titles).flatMap((group) => group.sections.map((section) => section.id))).toEqual(["skills-tools"]);
    expect(filterSettings("always allow", titles).flatMap((group) => group.sections.map((section) => section.id))).toEqual(["remembered"]);
    expect(filterSettings("slack", titles).map((group) => group.title)).toEqual(["Access"]);
  });
  it("returns no groups when nothing matches", () => {
    expect(filterSettings("zebra", titles)).toEqual([]);
  });
  it("lists each section once", () => {
    const ids = SETTINGS_GROUPS.flatMap((group) => group.sections.map((section) => section.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
