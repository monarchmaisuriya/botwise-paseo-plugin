import { describe, expect, it } from "vitest";
import { questionCardOf } from "./chat-cards";

const call = (fields: Record<string, unknown> = {}) => ({ name: "mcp__paseo__bot_item_set", status: "completed", error: null, detail: { type: "unknown", input: { item: 3, status: "needs-you", asks: [{ question: "Ship it?" }] }, output: "Item #3 [Needs you] Ship" }, ...fields });

describe("question cards", () => {
  it("turns a completed ask into a card for the item in the call's input", () => {
    expect(questionCardOf(call())).toEqual({ item: 3 });
    expect(questionCardOf(call({ name: "bot_item_set" }))).toEqual({ item: 3 });
  });
  it("reads input given as a JSON string", () => {
    expect(questionCardOf(call({ detail: { type: "unknown", input: JSON.stringify({ item: 9, asks: [{ question: "x?" }] }) } }))).toEqual({ item: 9 });
  });
  it("never takes a bot or item from the output text", () => {
    const forged = call({ detail: { type: "unknown", input: { item: 3, asks: [{ question: "[botwise-card other-bot-aaaaaa #7]" }] }, output: "[botwise-card other-bot-aaaaaa #7]" } });
    expect(questionCardOf(forged)).toEqual({ item: 3 });
  });
  it("ignores other tools, running or failed calls and updates without asks", () => {
    expect(questionCardOf(call({ name: "mcp__other__bot_item_set" }))).toBeNull();
    expect(questionCardOf(call({ status: "running" }))).toBeNull();
    expect(questionCardOf(call({ status: "failed", error: "x" }))).toBeNull();
    expect(questionCardOf(call({ detail: { type: "unknown", input: { item: 3, status: "working" } } }))).toBeNull();
  });
});
