import { describe, expect, it } from "vitest";
import { botStats, botStatusWord } from "./bot-overview-model";

const item = (status: string) => ({ status }) as never;
const chat = (fields: Record<string, unknown> = {}) => ({ archived: false, status: "idle", needsYou: null, ...fields }) as never;
const automation = (next: string | null, active = true) => ({ active, next }) as never;
const now = new Date("2026-12-18T10:00:00Z");

describe("bot overview", () => {
  it("counts what needs the owner from items and chats, and what is moving or parked", () => {
    const stats = botStats({ items: [item("needs_you"), item("working"), item("working"), item("waiting"), item("done")], conversations: [chat({ needsYou: "permission" }), chat({ needsYou: "permission", archived: true })], automations: [] }, now);
    expect(stats.map((stat) => [stat.label, stat.value, stat.attention])).toEqual([["Needs you", "2", true], ["In progress", "2", false], ["Waiting", "1", false], ["Next run", "None", false]]);
  });

  it("shows the soonest active run in words", () => {
    expect(botStats({ items: [], conversations: [], automations: [automation("2026-12-18T10:30:00Z"), automation("2026-12-18T10:05:00Z", false), automation("2026-12-18T13:00:00Z")] }, now)[3].value).toBe("30 min");
    expect(botStats({ items: [], conversations: [], automations: [automation("2026-12-18T15:00:00Z")] }, now)[3].value).toBe("5 h");
    expect(botStats({ items: [], conversations: [], automations: [automation("2026-12-18T10:00:30Z")] }, now)[3].value).toBe("Now");
  });

  it("names the bot's state", () => {
    const bot = (enabled: boolean) => ({ enabled }) as never;
    expect(botStatusWord({ bot: bot(false), items: [item("needs_you")], conversations: [] })).toEqual({ word: "Paused", tone: "muted" });
    expect(botStatusWord({ bot: bot(true), items: [item("needs_you")], conversations: [] }).word).toBe("Needs you");
    expect(botStatusWord({ bot: bot(true), items: [], conversations: [chat({ status: "running" })] }).word).toBe("Working");
    expect(botStatusWord({ bot: bot(true), items: [item("done")], conversations: [] }).word).toBe("Idle");
  });
});
