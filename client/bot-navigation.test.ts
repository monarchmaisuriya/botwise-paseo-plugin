import { expect, it } from "vitest";
import { botNavigation, botTab, BOT_CONFIGURATION_TABS, BOT_TABS, uncertainAutomationCount } from "./bot-navigation";

it("keeps daily work primary and configuration out of the primary tabs", () => {
  expect(BOT_TABS).toEqual([
    { id: "home", label: "Work" },
    { id: "chats", label: "Chats" },
    { id: "automations", label: "Automations" },
    { id: "settings", label: "Settings" },
  ]);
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

it("retains configuration deep links under Settings", () => {
  expect(botNavigation("skills")).toEqual({ tab: "skills", primaryTab: "settings", configuration: true, homeView: "work" });
  expect(botNavigation("connectors")).toEqual({ tab: "connectors", primaryTab: "settings", configuration: true, homeView: "work" });
  expect(botNavigation("settings")).toEqual({ tab: "settings", primaryTab: "settings", configuration: true, homeView: "work" });
  expect(BOT_CONFIGURATION_TABS).toEqual([{ id: "settings", label: "General" }, { id: "skills", label: "Skills" }, { id: "connectors", label: "Connectors" }]);
});

it("falls back to Work for absent or invalid route ids", () => {
  expect(botTab(undefined)).toBe("home");
  expect(botTab("")).toBe("home");
  expect(botTab("unknown")).toBe("home");
});

it("selects the automation view without changing the legacy home route", () => {
  expect(botNavigation("automations")).toEqual({ tab: "automations", primaryTab: "automations", configuration: false, homeView: "automations" });
  expect(botNavigation("home")).toEqual({ tab: "home", primaryTab: "home", configuration: false, homeView: "work" });
});
