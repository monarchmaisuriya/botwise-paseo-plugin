import { expect, it } from "vitest";
import { botNavigation, botTab, BOT_TABS, sectionTab, uncertainAutomationCount } from "./bot-navigation";

it("has one row of tabs, each with an icon, with work first and settings last", () => {
  expect(BOT_TABS.map((tab) => [tab.id, tab.label, typeof tab.icon])).toEqual([
    ["home", "Work", "string"],
    ["chats", "Chats", "string"],
    ["automations", "Automations", "string"],
    ["knowledge", "Knowledge", "string"],
    ["settings", "Settings", "string"],
  ]);
});

it("keeps older deep links working: skills opens Knowledge, connectors opens Settings at Access", () => {
  expect(botNavigation("skills")).toEqual({ tab: "knowledge", section: "skills", homeView: "work" });
  expect(botNavigation("connectors")).toEqual({ tab: "settings", section: "connectors", homeView: "work" });
  expect(botNavigation("settings")).toEqual({ tab: "settings", section: null, homeView: "work" });
  expect(botNavigation("knowledge")).toEqual({ tab: "knowledge", section: null, homeView: "work" });
});

it("opens a named section only on the tab that holds it", () => {
  expect(botNavigation("knowledge", "tidy").section).toBe("tidy");
  expect(botNavigation("settings", "look").section).toBe("look");
  expect(botNavigation("settings", "tidy").section).toBeNull();
  expect(botNavigation("settings", "bogus").section).toBeNull();
  expect(sectionTab("tidy")).toBe("knowledge");
  expect(sectionTab("connectors")).toBe("settings");
});

it("falls back to Work for absent or invalid route ids", () => {
  expect(botTab(undefined)).toBe("home");
  expect(botTab("")).toBe("home");
  expect(botTab("unknown")).toBe("home");
});

it("selects the automation view without changing the legacy home route", () => {
  expect(botNavigation("automations")).toEqual({ tab: "automations", section: null, homeView: "automations" });
  expect(botNavigation("home")).toEqual({ tab: "home", section: null, homeView: "work" });
});

it("keeps older unknown automation attempts visible even after a newer success", () => {
  expect(uncertainAutomationCount([{ runs: [
    { at: "2026-12-07T10:00:00Z", status: "succeeded", outcome: "succeeded", agentId: null, note: null },
    { at: "2026-12-06T10:00:00Z", status: "failed", outcome: "unknown", agentId: null, note: null },
  ] }])).toBe(1);
});

it("counts uncertain delivery once per automation and excludes acknowledged attempts", () => {
  expect(uncertainAutomationCount([{ runs: [
    { at: "2026-12-07T10:00:00Z", status: "failed", delivery: "uncertain", agentId: null, note: null },
    { at: "2026-12-06T10:00:00Z", status: "failed", outcome: "unknown", agentId: null, note: null },
  ] }, { runs: [
    { at: "2026-12-07T10:00:00Z", status: "failed", outcome: "unknown", acknowledgedAt: "2026-12-07T11:00:00Z", agentId: null, note: null },
  ] }])).toBe(1);
  expect(uncertainAutomationCount([])).toBe(0);
});
it("opens the shared library link in Knowledge tools", () => {
  expect(botNavigation("knowledge","skills-tools").section).toBe("skills-tools");
});
