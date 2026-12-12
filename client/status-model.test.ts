import { expect, it } from "vitest";
import { botState, conversationState, itemState, outcomeState, STATUS_MOTION, statusColor } from "./status-model";

it("shows unread completed turns separately from read idle chats", () => {
  expect(conversationState("idle", null, true, "finished")).toBe("attention");
  expect(conversationState("idle", null, false, null)).toBe("done");
});

it("uses the same Working state for initializing and running chats", () => {
  expect(conversationState("initializing", null)).toBe("running");
  expect(conversationState("running", null)).toBe("running");
});

it("matches Morphise precedence across permission, failure, working, unread and seen errors", () => {
  expect(conversationState("running", null, true, "permission")).toBe("needs_input");
  expect(conversationState("error", null, true, "error")).toBe("failed");
  expect(conversationState("running", null, true, "finished")).toBe("running");
  expect(conversationState("error", null, false, null)).toBe("done");
  expect(botState(true, [{ status: "idle", needsYou: null, archived: false, requiresAttention: true, attentionReason: "finished" }], false, false, null)).toBe("attention");
});

it("uses the Morphise default motion language for all six states", () => {
  expect(STATUS_MOTION.loading.duration).toBe(800);
  expect(STATUS_MOTION.running.duration).toBe(800);
  expect(STATUS_MOTION.needs_input.duration).toBe(3200);
  expect(STATUS_MOTION.attention.duration).toBe(3200);
  expect(STATUS_MOTION.failed).toEqual({ label: "Failed", duration: 0, ring: true });
  expect(STATUS_MOTION.done.ring).toBe(false);
  expect(STATUS_MOTION.done.duration).toBe(0);
});

it("keeps permission and error precedence over running state", () => {
  expect(conversationState("running", "permission")).toBe("needs_input");
  expect(conversationState("running", "error")).toBe("failed");
  expect(conversationState("initializing", null)).toBe("running");
  expect(conversationState("running", null)).toBe("running");
  expect(conversationState("idle", null)).toBe("done");
  expect(conversationState("closed", null)).toBe("done");
});

it("uses the same conversation rules for bot aggregation and ignores archived states", () => {
  expect(botState(true, [{ status: "initializing", needsYou: null, archived: false }], false, false, null)).toBe("running");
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

it("uses the theme's accent for working and theme semantic colors for the rest", () => {
  const colors = { accent: "blue", statusWarning: "amber", statusDanger: "red", statusSuccess: "green", foregroundMuted: "gray" };
  expect(statusColor(colors, "running")).toBe("blue");
  expect(statusColor(colors, "loading")).toBe("blue");
  expect(statusColor(colors, "needs_input")).toBe("amber");
  expect(statusColor(colors, "failed")).toBe("red");
});

it("draws a chat waiting on work it started as busy with a Waiting label, never as needing the owner", () => {
  expect(conversationState("idle", null, false, null, 2)).toBe("waiting");
  expect(conversationState("running", null, false, null, 2)).toBe("running");
  expect(conversationState("idle", "permission", true, "permission", 2)).toBe("needs_input");
  expect(STATUS_MOTION.waiting.label).toBe("Waiting");
  expect(statusColor({ accent: "blue", statusWarning: "amber", statusDanger: "red", statusSuccess: "green", foregroundMuted: "gray" }, "waiting")).toBe("blue");
  expect(botState(true, [{ status: "idle", needsYou: null, archived: false, waitingOn: 1 }], false, false, null)).toBe("waiting");
});

it("treats an item waiting on something outside the bot and owner as busy, and only Needs you as the owner's move", () => {
  expect(itemState("waiting")).toBe("waiting");
  expect(itemState("needs_you")).toBe("needs_input");
  expect(outcomeState("waiting_permission")).toBe("needs_input");
});
