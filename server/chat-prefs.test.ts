import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BotChat } from "../shared/bots";
import { applyChatPrefs, byPin, ChatPrefs, MAX_PINNED } from "./chat-prefs";
import { BotStore } from "./store";

let root: string;
let prefs: ChatPrefs;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "botwise-chatprefs-")); prefs = new ChatPrefs(new BotStore(root), join(root, "chats.json")); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const chat = (agentId: string, updatedAt: string, fields: Partial<BotChat> = {}) => ({ agentId, botId: "b", botName: "Scout", title: `Scout · ${agentId}`, status: "idle", needsYou: null, updatedAt, source: "app", avatar: { mascot: "spark", color: "#aabbcc" }, workspaceId: null, provider: "", model: null, pending: 0, waitingOn: 0, runIds: [], ...fields }) as BotChat;

describe("chat names and pins", () => {
  it("renames a chat, and an empty name restores the original", async () => {
    await prefs.rename("a1", "Release prep");
    expect(applyChatPrefs([chat("a1", "2026-12-01")], await prefs.read())[0].title).toBe("Release prep");
    await prefs.rename("a1", "  ");
    expect(applyChatPrefs([chat("a1", "2026-12-01")], await prefs.read())[0].title).toBe("Scout · a1");
  });

  it("marks pinned chats, newest pin first, with a fixed order for pins made in the same moment", async () => {
    await prefs.pin("old", true, new Date("2026-12-01T00:00:00Z"));
    await prefs.pin("mid", true, new Date("2026-12-02T00:00:00Z"));
    await prefs.pin("same", true, new Date("2026-12-02T00:00:00Z"));
    const marked = applyChatPrefs([chat("new", "2026-12-03"), chat("old", "2026-12-01"), chat("mid", "2026-12-02"), chat("same", "2026-12-02")], await prefs.read());
    expect(marked.filter((row) => row.pinned).sort(byPin).map((row) => row.agentId)).toEqual(["mid", "same", "old"]);
    await prefs.pin("mid", false);
    expect(applyChatPrefs([chat("mid", "2026-12-02")], await prefs.read())[0].pinned).toBe(false);
  });

  it("pins and renames an automation row under its automation key, which every run of it shares", async () => {
    await prefs.pin("automation:weekly-build", true, new Date("2026-12-01T00:00:00Z"));
    await prefs.rename("automation:weekly-build", "Build report");
    const [row] = applyChatPrefs([chat("dec-21", "2026-12-21", { automationId: "weekly-build", runs: 2 })], await prefs.read());
    expect(row).toMatchObject({ pinned: true, title: "Build report" });
    const [other] = applyChatPrefs([chat("dec-21", "2026-12-21")], await prefs.read());
    expect(other).toMatchObject({ pinned: false, title: "Scout · dec-21" });
  });

  it("shows a pin or name saved on one run before its automation had a row, and moves it to the row", async () => {
    await prefs.pin("dec-14", true, new Date("2026-12-14T00:00:00Z"));
    await prefs.rename("dec-14", "Old name");
    const row = async () => applyChatPrefs([chat("dec-21", "2026-12-21", { automationId: "weekly-build", runs: 2, runIds: ["dec-21", "dec-14"] })], await prefs.read())[0];
    expect(await row()).toMatchObject({ pinned: true, title: "Old name" });
    await prefs.moveToRow(["dec-21", "dec-14"], "automation:weekly-build");
    expect(Object.keys(await prefs.read())).toEqual(["automation:weekly-build"]);
    expect(await row()).toMatchObject({ pinned: true, title: "Old name" });
  });

  it("re-pinning keeps the original pin time", async () => {
    await prefs.pin("a", true, new Date("2026-12-01T00:00:00Z"));
    await prefs.pin("a", true, new Date("2026-12-09T00:00:00Z"));
    expect((await prefs.read()).a.pinnedAt).toBe("2026-12-01T00:00:00.000Z");
  });

  it("never passes the pin limit when pins arrive together", async () => {
    await Promise.allSettled(Array.from({ length: MAX_PINNED + 3 }, (_, i) => prefs.pin(`c${i}`, true)));
    expect(Object.values(await prefs.read()).filter((pref) => pref.pinnedAt)).toHaveLength(MAX_PINNED);
  });

  it(`keeps at most ${MAX_PINNED} pins and names of at most 120 characters`, async () => {
    for (let i = 0; i < MAX_PINNED; i++) await prefs.pin(`c${i}`, true);
    await expect(prefs.pin("extra", true)).rejects.toThrow(String(MAX_PINNED));
    await expect(prefs.rename("a1", "x".repeat(121))).rejects.toThrow("120");
  });

  it("forgets names and pins for chats that are gone", async () => {
    await prefs.rename("gone", "Old");
    await prefs.pin("gone", true);
    await prefs.forget(new Set(["kept"]));
    expect(await prefs.read()).toEqual({});
  });
});
