import { describe, expect, it } from "vitest";
import type { BotAttention } from "../shared/bots";
import { boundBotOf, chatFooterBot, FOOTER_INSET, turnInProgress } from "./chat-footer-model";

const avatar = { mascot: "spark", color: "#b3dbf4" } as BotAttention["avatar"];
const attention = (fields: Partial<BotAttention> = {}): BotAttention => ({ botId: "scout-aaaaaa", name: "Scout", permission: 0, error: 0, open: 1, items: 0, avatar, ...fields });

describe("bot chat footer", () => {
  it("reads the bound bot from the chat's metadata and ignores every other chat", () => {
    expect(boundBotOf({ botwise: { botId: "scout-aaaaaa", source: "app" } })).toBe("scout-aaaaaa");
    for (const metadata of [{}, { botwise: null }, { botwise: [] }, { botwise: { botId: 7 } }, { other: { botId: "scout-aaaaaa" } }]) expect(boundBotOf(metadata)).toBeNull();
  });

  it("shows the bot's name and its shared status, or nothing until the bot is in the attention feed", () => {
    expect(chatFooterBot("scout-aaaaaa", null)).toBeNull();
    expect(chatFooterBot("scout-aaaaaa", [attention({ botId: "other-bbbbbb" })])).toBeNull();
    expect(chatFooterBot("scout-aaaaaa", [attention()])).toEqual({ botId: "scout-aaaaaa", name: "Scout", avatar, state: "done", summary: "1 chat" });
    expect(chatFooterBot("scout-aaaaaa", [attention({ permission: 1 })])).toMatchObject({ state: "needs_input", summary: "1 needs you · Waiting for approval" });
    expect(chatFooterBot("scout-aaaaaa", [attention({ error: 1 })])).toMatchObject({ state: "failed", summary: "1 needs you · Stopped with an error" });
    expect(chatFooterBot("scout-aaaaaa", [attention({ items: 2, open: 0 })])).toMatchObject({ state: "needs_input", summary: "2 needs you · 2 decisions" });
  });
});

describe("turns", () => {
  it("chat footers wait while the turn runs, starts or is not known yet", () => {
    expect([turnInProgress("running"), turnInProgress("initializing"), turnInProgress(null), turnInProgress(undefined)]).toEqual([true, true, true, true]);
    expect([turnInProgress("idle"), turnInProgress("error"), turnInProgress("closed")]).toEqual([false, false, false]);
  });
});

describe("footer placement", () => {
  it("sits 24 px below the last row and 8 px in from the chat column", () => {
    expect(FOOTER_INSET).toEqual({ marginTop: 24, paddingHorizontal: 8 });
  });
});
