import { describe, expect, it } from "vitest";
import { botsToShow, needingYou, sidebarState } from "../shared/bots";
import { attentionFromConversations, AttentionFeed, recentChats } from "./attention";

const avatar = { mascot: "spark" as const, color: "#b3dbf4" };

const conversation = (agentId: string, needsYou: "permission" | "error" | null, updatedAt = "2026-11-29T10:00:00Z", archived = false) => ({
  agentId,
  workspaceId: null,
  title: null,
  status: "idle" as const,
  needsYou,
  archived,
  updatedAt,
  source: "app" as const,
  provider: "claude",
  model: null,
  requests: [],
  lastError: null,
});

describe("attentionFromConversations", () => {
  const scout = { id: "scout-aaaaaa", name: "Scout", enabled: true };
  const reviewer = { id: "reviewer-bbbbbb", name: "Reviewer", enabled: true };
  const quiet = { id: "quiet-cccccc", name: "Quiet", enabled: true };

  it("lists every enabled bot: those that need you first, newest first, then the rest by name", () => {
    const byBot = new Map([
      ["scout-aaaaaa", [conversation("a1", "permission", "2026-11-29T09:00:00Z"), conversation("a2", null)]],
      ["reviewer-bbbbbb", [conversation("b1", "error", "2026-11-29T11:00:00Z"), conversation("b2", "permission", "2026-11-29T10:30:00Z")]],
      ["quiet-cccccc", [conversation("c1", null), conversation("c2", null, "2026-11-29T10:00:00Z", true)]],
    ]);
    expect(attentionFromConversations(byBot, [quiet, scout, reviewer])).toEqual([
      { botId: "reviewer-bbbbbb", name: "Reviewer", permission: 1, error: 1, open: 2, items: 0, avatar },
      { botId: "scout-aaaaaa", name: "Scout", permission: 1, error: 0, open: 2, items: 0, avatar },
      { botId: "quiet-cccccc", name: "Quiet", permission: 0, error: 0, open: 1, items: 0, avatar },
    ]);
  });

  it("includes bots with no conversations and leaves out turned-off bots and unknown ids", () => {
    const byBot = new Map([["gone-dddddd", [conversation("d1", "permission")]]]);
    expect(attentionFromConversations(byBot, [{ id: "off-eeeeee", name: "Off", enabled: false }, { id: "new-ffffff", name: "New", enabled: true }])).toEqual([
      { botId: "new-ffffff", name: "New", permission: 0, error: 0, open: 0, items: 0, avatar },
    ]);
  });
});

describe("botsToShow", () => {
  const bots = [
    { botId: "reviewer-bbbbbb", name: "Reviewer", permission: 1, error: 0, open: 1, items: 0, avatar },
    { botId: "quiet-cccccc", name: "Quiet", permission: 0, error: 0, open: 3, items: 0, avatar },
  ];

  it("shows only bots that need you by default, and every bot when chosen", () => {
    expect(botsToShow(bots, "needs-you").map((b) => b.botId)).toEqual(["reviewer-bbbbbb"]);
    expect(botsToShow(bots, "all").map((b) => b.botId)).toEqual(["reviewer-bbbbbb", "quiet-cccccc"]);
  });

  it("counts how many bots need you, in either mode", () => {
    expect(needingYou(bots)).toBe(1);
  });
});

describe("sidebarState", () => {
  const waiting = { botId: "scout-aaaaaa", name: "Scout", permission: 1, error: 0, open: 1, items: 0, avatar };
  const quiet = { botId: "quiet-cccccc", name: "Quiet", permission: 0, error: 0, open: 2, items: 0, avatar };

  it("is connecting until the first list arrives, whatever the mode", () => {
    expect(sidebarState(null, "needs-you")).toEqual({ kind: "connecting" });
    expect(sidebarState(null, "all")).toEqual({ kind: "connecting" });
  });

  it("is empty when there are no bots, in either mode", () => {
    expect(sidebarState([], "needs-you")).toEqual({ kind: "empty" });
    expect(sidebarState([], "all")).toEqual({ kind: "empty" });
  });

  it("is calm when bots exist but none needs you in the default mode", () => {
    expect(sidebarState([quiet], "needs-you")).toEqual({ kind: "calm", bots: 1 });
  });

  it("lists bots that need you, or every bot in All bots mode", () => {
    expect(sidebarState([waiting, quiet], "needs-you")).toEqual({ kind: "list", bots: [waiting] });
    expect(sidebarState([waiting, quiet], "all")).toEqual({ kind: "list", bots: [waiting, quiet] });
    expect(sidebarState([quiet], "all")).toEqual({ kind: "list", bots: [quiet] });
  });
});

describe("recentChats", () => {
  it.each(["24h", "48h", "7d", "30d"] as const)("includes the exact cutoff for %s and excludes older or invalid dates", (activity) => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    const hours = { "24h": 24, "48h": 48, "7d": 168, "30d": 720 }[activity];
    const cutoff = now - hours * 3_600_000;
    const byBot = new Map([["test-aaaaaa", [conversation("boundary", null, new Date(cutoff).toISOString()), conversation("old", "permission", new Date(cutoff - 1).toISOString()), conversation("invalid", null, "bad-date"), conversation("future", null, "2026-12-04T12:00:00Z")]]]);
    expect(recentChats(byBot, [{ id: "test-aaaaaa", name: "Test", enabled: true }], 30, { sort: "recent", activity }, now).chats.map((chat) => chat.agentId)).toEqual(["future", "boundary"]);
  });
  it("filters the activity window and sorts by recency before applying the cap", () => {
    const byBot = new Map([["scout-aaaaaa", [conversation("old-approval", "permission", "2026-11-01T00:00:00Z"), conversation("boundary", null, "2026-12-02T12:00:00Z"), conversation("latest", null, "2026-12-03T11:00:00Z")]]]);
    const result = recentChats(byBot, [{ id: "scout-aaaaaa", name: "Scout", enabled: true }], 1, { sort: "recent", activity: "24h" }, Date.parse("2026-12-03T12:00:00Z"));
    expect(result.chats.map((chat) => chat.agentId)).toEqual(["latest"]);
    expect(result.total).toBe(2);
  });
  it("lists open chats of turned-on bots, newest first, capped, with the bot's name and picture", () => {
    const scout = { id: "scout-aaaaaa", name: "Scout", enabled: true, avatar };
    const off = { id: "off-bbbbbb", name: "Off", enabled: false };
    const byBot = new Map([
      ["scout-aaaaaa", [conversation("a1", null, "2026-11-29T09:00:00Z"), conversation("a2", "permission", "2026-11-29T11:00:00Z"), conversation("a3", null, "2026-11-29T12:00:00Z", true)]],
      ["off-bbbbbb", [conversation("b1", null, "2026-11-29T13:00:00Z")]],
      ["gone-cccccc", [conversation("c1", null)]],
    ]);
    const { chats, total } = recentChats(byBot, [scout, off]);
    expect(chats.map((chat) => chat.agentId)).toEqual(["a2", "a1"]);
    expect(total).toBe(2);
    expect(chats[0]).toMatchObject({ botId: "scout-aaaaaa", botName: "Scout", avatar, needsYou: "permission", status: "idle", source: "app" });
    expect(recentChats(byBot, [scout], 1).chats).toHaveLength(1);
  });

  it("always keeps chats that need you, even past the cap, and leaves out closed chats", () => {
    const scout = { id: "scout-aaaaaa", name: "Scout", enabled: true, avatar };
    const many = Array.from({ length: 31 }, (_, index) => conversation(`n${index}`, null, `2026-11-29T10:${String(30 - index).padStart(2, "0")}:00Z`));
    const oldWaiting = conversation("old", "permission", "2026-11-01T00:00:00Z");
    const closed = { ...conversation("gone", null, "2026-11-30T00:00:00Z"), status: "closed" as const };
    const { chats, total } = recentChats(new Map([["scout-aaaaaa", [...many, oldWaiting, closed]]]), [scout], 30);
    expect(chats).toHaveLength(30);
    expect(chats[0].agentId).toBe("old");
    expect(chats.some((chat) => chat.agentId === "gone")).toBe(false);
    expect(total).toBe(32);
  });
});

describe("AttentionFeed", () => {
  it("sends the current list to a new subscriber and pushes only changes", async () => {
    let result = [{ botId: "scout-aaaaaa", name: "Scout", permission: 1, error: 0, open: 1, items: 0, avatar }];
    const feed = new AttentionFeed(async () => result);
    const seen: unknown[] = [];
    const stop = await feed.subscribe((bots) => seen.push(bots));
    await feed.refresh();
    result = [];
    await feed.refresh();
    expect(seen).toEqual([[{ botId: "scout-aaaaaa", name: "Scout", permission: 1, error: 0, open: 1, items: 0, avatar }], []]);
    stop();
    result = [{ botId: "x-aaaaaa", name: "X", permission: 0, error: 1, open: 1, items: 0, avatar }];
    await feed.refresh();
    expect(seen).toHaveLength(2);
  });

  it("reads fresh for a subscriber that arrives after everyone left, instead of sending the old list", async () => {
    let result = [{ botId: "scout-aaaaaa", name: "Scout", permission: 1, error: 0, open: 1, items: 0, avatar }];
    const feed = new AttentionFeed(async () => result);
    const stop = await feed.subscribe(() => {});
    stop();
    result = [];
    const seen: unknown[] = [];
    await feed.subscribe((bots) => seen.push(bots));
    expect(seen).toEqual([[]]);
  });

  it("keeps the last list and reports the error when a refresh fails", async () => {
    let fail = false;
    const errors: string[] = [];
    const feed = new AttentionFeed(async () => {
      if (fail) throw new Error("daemon busy");
      return [{ botId: "scout-aaaaaa", name: "Scout", permission: 1, error: 0, open: 1, items: 0, avatar }];
    }, (message) => errors.push(message));
    const seen: unknown[] = [];
    await feed.subscribe((bots) => seen.push(bots));
    fail = true;
    await feed.refresh();
    expect(seen).toHaveLength(1);
    expect(errors).toEqual(["botwise: could not refresh bots that need you: daemon busy"]);
  });

  it("runs one refresh at a time and coalesces requests made while one is running", async () => {
    let calls = 0;
    let release: () => void = () => {};
    const feed = new AttentionFeed(async () => {
      calls += 1;
      await new Promise<void>((resolve) => (release = resolve));
      return [];
    });
    const first = feed.refresh();
    const second = feed.refresh();
    const third = feed.refresh();
    release();
    await first;
    release();
    await Promise.all([second, third]);
    expect(calls).toBe(2);
  });
});
