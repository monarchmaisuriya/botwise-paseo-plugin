import { expect, it } from "vitest";
import { botState, conversationState, hasStatusMark, itemState, outcomeState, STATUS_MOTION, STATUS_SPIN_MS, statusColor, statusMarkColor } from "./status-model";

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

it("turns busy marks fast and the owner's, failed and unread marks slowly, as Morphise's spinners do", () => {
  for (const state of ["loading", "running", "waiting"] as const) expect(STATUS_MOTION[state].duration).toBe(STATUS_SPIN_MS.fast);
  for (const state of ["needs_input", "failed", "attention"] as const) expect(STATUS_MOTION[state].duration).toBe(STATUS_SPIN_MS.slow);
  expect(STATUS_SPIN_MS).toEqual({ fast: 900, slow: 2400 });
});

it("draws no mark for a settled state and a mark for every other", () => {
  expect(hasStatusMark("done")).toBe(false);
  for (const state of ["loading", "running", "waiting", "needs_input", "failed", "attention"] as const) expect(hasStatusMark(state)).toBe(true);
});

it("draws busy marks and text in working blue for the surface, never the theme's accent", () => {
  const theme = { accent: "teal", statusWarning: "amber", statusDanger: "red", statusSuccess: "green", foregroundMuted: "gray" };
  for (const state of ["loading", "running", "waiting"] as const) {
    expect(statusMarkColor({ ...theme, surface0: "#141414" }, state)).toBe("#5caaf6");
    expect(statusMarkColor({ ...theme, surface0: "#ffffff" }, state)).toBe("#268ae0");
    expect(statusMarkColor({ ...theme, surface0: "rgb(250, 250, 250)" }, state)).toBe("#268ae0");
    expect(statusMarkColor({ ...theme, surface0: "black" }, state)).toBe("#5caaf6");
    expect(statusColor({ ...theme, surface0: "#141414" }, state)).toBe("#5caaf6");
    expect(statusColor({ ...theme, surface0: "#ffffff" }, state)).toBe("#1a6fc0");
  }
  expect(statusMarkColor({ ...theme, surface0: "#ffffff" }, "needs_input")).toBe("amber");
  expect(statusMarkColor({ ...theme, surface0: "#ffffff" }, "failed")).toBe("red");
  expect(statusMarkColor({ ...theme, surface0: "#ffffff" }, "attention")).toBe("green");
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

it("uses working blue for busy states and theme semantic colors for the rest", () => {
  const colors = { accent: "teal", statusWarning: "amber", statusDanger: "red", statusSuccess: "green", foregroundMuted: "gray", surface0: "#141414" };
  expect(statusColor(colors, "running")).toBe("#5caaf6");
  expect(statusColor(colors, "loading")).toBe("#5caaf6");
  expect(statusColor(colors, "needs_input")).toBe("amber");
  expect(statusColor(colors, "failed")).toBe("red");
});

it("draws a chat waiting on work it started as busy with a Waiting label, never as needing the owner", () => {
  expect(conversationState("idle", null, false, null, 2)).toBe("waiting");
  expect(conversationState("running", null, false, null, 2)).toBe("running");
  expect(conversationState("idle", "permission", true, "permission", 2)).toBe("needs_input");
  expect(STATUS_MOTION.waiting.label).toBe("Waiting");
  expect(statusColor({ statusWarning: "amber", statusDanger: "red", statusSuccess: "green", foregroundMuted: "gray", surface0: "#141414" }, "waiting")).toBe("#5caaf6");
  expect(botState(true, [{ status: "idle", needsYou: null, archived: false, waitingOn: 1 }], false, false, null)).toBe("waiting");
});

it("treats an item waiting on something outside the bot and owner as busy, and only Needs you as the owner's move", () => {
  expect(itemState("waiting")).toBe("waiting");
  expect(itemState("needs_you")).toBe("needs_input");
  expect(outcomeState("waiting_permission")).toBe("needs_input");
});
