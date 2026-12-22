import { expect, it } from "vitest";
import { automationSchema } from "./items";
import { proposalChangeSchema } from "./workflows";

const row = { id: "weekly-build", name: "Weekly Build Update", prompt: "Report", schedule: { kind: "weekly", time: "09:00", day: 1, cron: "0 9 * * 1" }, active: true, createdAt: "2026-12-01T00:00:00.000Z", lastSlot: null, runs: [] };

it.each(["week", "new"])("reads a stored %s run setting as its own workspace", (stored) => {
  expect(automationSchema.parse({ ...row, runIn: stored }).runIn).toBe("workspace");
});

it.each(["home", "workspace", "background"])("keeps the %s run setting", (value) => {
  expect(automationSchema.parse({ ...row, runIn: value }).runIn).toBe(value);
});

it("refuses an unknown run setting loudly", () => {
  expect(() => automationSchema.parse({ ...row, runIn: "elsewhere" })).toThrow();
});

it("reads a pending proposal saved with an old run setting", () => {
  const change = proposalChangeSchema.parse({ kind: "automation-save", id: null, name: "Radar", prompt: "Read", schedule: row.schedule, runIn: "week", runtime: null, expected: null });
  expect(change).toMatchObject({ runIn: "workspace" });
});
