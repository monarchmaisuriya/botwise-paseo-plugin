import { expect, it } from "vitest";
import { proposalPreview } from "./proposal-preview";

it("names the automation's own workspace in reviewed automation changes", () => {
  const fields = proposalPreview({ kind: "automation-save", id: null, name: "Radar", prompt: "Read", schedule: { kind: "weekly", time: "09:00", day: 1, cron: "" }, runIn: "workspace", runtime: null, expected: null });
  expect(fields.find((field) => field.label === "Runs in")?.value).toBe("Its own workspace, a new tab each run");
});
