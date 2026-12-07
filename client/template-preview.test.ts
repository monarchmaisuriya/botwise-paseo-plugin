import { expect, it } from "vitest";
import { templatePreviewSummary } from "./template-preview";

it("shows connector setup and paused schedules before template details", () => {
  expect(templatePreviewSummary({ connectors: ["github", "slack"], schedules: [{ id: "daily", what: "Daily report", when: "Weekdays at 9", cron: "0 9 * * 1-5", prompt: "Report" }], events: [{ id: "review", name: "Review requested", source: "github", prompt: "Review" }] })).toEqual([
    "Works best with: github, slack. Set up in Connectors.",
    "1 schedule included, starts off: Weekdays at 9.",
    "1 event trigger to set up in Connectors.",
  ]);
});

it("does not invent requirements or schedules for a blank template", () => {
  expect(templatePreviewSummary({ connectors: [], schedules: [], events: [] })).toEqual([]);
});

it("keeps every included schedule time in the initial summary", () => {
  expect(templatePreviewSummary({ connectors: [], schedules: [
    { id: "morning", what: "Morning report", when: "Daily at 9", cron: "0 9 * * *", prompt: "Report" },
    { id: "evening", what: "Evening report", when: "Daily at 17", cron: "0 17 * * *", prompt: "Report" },
  ], events: [] })).toEqual(["2 schedules included, starts off: Daily at 9; Daily at 17."]);
});
