import { expect, it } from "vitest";
import { proposalPreview } from "./proposal-preview";

it("names weekly workspace placement explicitly in reviewed automation changes", () => {
  const fields = proposalPreview({ kind: "automation-save", id: null, name: "Radar", prompt: "Read", schedule: { kind: "weekly", time: "09:00", day: 1, cron: "" }, runIn: "week", runtime: null, expected: null });
  expect(fields.find((field) => field.label === "Runs in")?.value).toBe("This week's workspace");
});
