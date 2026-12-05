import { expect, it } from "vitest";
import { evidenceLabel } from "./evidence";

it("does not call an ended item verified without evidence", () => {
  expect(evidenceLabel({})).toBe("Deliverable not verified");
});

it("keeps a failed check visible even in owner evidence", () => {
  expect(evidenceLabel({ evidence: { summary: "Checked", source: "owner", recordedAt: "now", checks: [{ criterion: "Tests", result: "failed", reference: null }] } })).toBe("Evidence includes failed checks");
});

it("does not promote bot-reported checks into independent verification", () => {
  expect(evidenceLabel({ evidence: { summary: "Checked", source: "bot", recordedAt: "now", checks: [{ criterion: "Tests", result: "passed", reference: null }] } })).toBe("Bot-reported evidence; not independently verified");
});
