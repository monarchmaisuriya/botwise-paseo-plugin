import { describe, expect, it } from "vitest";
import { crewCard, crewOrder, gridColumns } from "./bots-grid-model";

const summary = (id: string, fields: Record<string, unknown> = {}) => ({ bot: { id, enabled: true, updatedAt: "2026-12-01T00:00:00Z" }, conversations: [], items: { needsYou: 0, working: 0, open: 0, latest: null }, automations: 0, ...fields }) as never;

describe("bot grid", () => {
  it("uses one column on phones and narrow windows, more as space grows", () => {
    expect(gridColumns(1200, true)).toBe(1);
    expect(gridColumns(500, false)).toBe(1);
    expect(gridColumns(700, false)).toBe(2);
    expect(gridColumns(1000, false)).toBe(3);
  });

  it("describes each bot's state in words", () => {
    expect(crewCard(summary("a", { bot: { id: "a", enabled: false, updatedAt: "" } })).line).toBe("Paused");
    expect(crewCard(summary("a", { items: { needsYou: 2, working: 0, open: 2, latest: null } }))).toMatchObject({ state: "needs", line: "2 need you", needs: 2 });
    expect(crewCard(summary("a", { conversations: [{ archived: false, status: "running", needsYou: null }] })).line).toBe("Working on 1");
    expect(crewCard(summary("a", { items: { needsYou: 0, working: 0, open: 3, latest: null } })).line).toBe("3 open items");
    expect(crewCard(summary("a")).line).toBe("Ready for work");
  });

  it("orders bots that need the owner first and paused bots last", () => {
    const order = crewOrder([
      summary("idle"),
      summary("paused", { bot: { id: "paused", enabled: false, updatedAt: "2026-12-09T00:00:00Z" } }),
      summary("needs", { items: { needsYou: 1, working: 0, open: 1, latest: null } }),
      summary("busy", { items: { needsYou: 0, working: 1, open: 1, latest: null } }),
    ]);
    expect(order.map((row: { bot: { id: string } }) => row.bot.id)).toEqual(["needs", "busy", "idle", "paused"]);
  });
});
