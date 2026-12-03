import { expect, it } from "vitest";
import { botState, conversationState, itemState, outcomeState, STATUS_MOTION, statusColor } from "./status-model";

it("uses the Morphise default motion language for all six states", () => {
  expect(STATUS_MOTION.loading.duration).toBe(900);
  expect(STATUS_MOTION.running.duration).toBe(900);
  expect(STATUS_MOTION.needs_input.duration).toBe(3200);
  expect(STATUS_MOTION.attention.duration).toBe(3200);
  expect(STATUS_MOTION.failed).toEqual({ label: "Failed", duration: 0, ring: true });
  expect(STATUS_MOTION.done.ring).toBe(false);
  expect(STATUS_MOTION.done.duration).toBe(0);
});

it("keeps permission and error precedence over running state", () => {
  expect(conversationState("running", "permission")).toBe("needs_input");
  expect(conversationState("running", "error")).toBe("failed");
  expect(conversationState("initializing", null)).toBe("loading");
  expect(conversationState("running", null)).toBe("running");
  expect(conversationState("idle", null)).toBe("done");
  expect(conversationState("closed", null)).toBe("done");
});

it("uses the same conversation rules for bot aggregation and ignores archived states", () => {
  expect(botState(true, [{ status: "initializing", needsYou: null, archived: false }], false, false, null)).toBe("loading");
  expect(botState(true, [{ status: "error", needsYou: null, archived: false }], false, false, null)).toBe("failed");
  expect(botState(true, [{ status: "error", needsYou: null, archived: true }], false, false, null)).toBe("done");
  expect(botState(true, [{ status: "error", needsYou: null, archived: false }], true, false, null)).toBe("needs_input");
  expect(botState(true, [], false, false, { failed: false })).toBe("attention");
});

it("maps work and lifecycle states without making terminal states spin", () => {
  expect(itemState("working")).toBe("running");
  expect(itemState("needs_you")).toBe("needs_input");
  expect(itemState("done")).toBe("done");
  expect(outcomeState("uncertain")).toBe("needs_input");
  expect(outcomeState("applying")).toBe("running");
  expect(outcomeState("failed")).toBe("failed");
  expect(outcomeState("succeeded")).toBe("done");
});

it("uses reference working blue and theme semantic colors", () => {
  const colors = { surface0: "#111111", statusWarning: "amber", statusDanger: "red", statusSuccess: "green", foregroundMuted: "gray" };
  expect(statusColor(colors, "running")).toBe("#5caaf6");
  expect(statusColor({ ...colors, surface0: "#ffffff" }, "running")).toBe("#268ae0");
  expect(statusColor(colors, "needs_input")).toBe("amber");
  expect(statusColor(colors, "failed")).toBe("red");
});
