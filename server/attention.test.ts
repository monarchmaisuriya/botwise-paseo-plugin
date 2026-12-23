import { describe, expect, it } from "vitest";
import { botsToShow, needingYou, sidebarState } from "../shared/bots";
import { attentionFromConversations, AttentionFeed, recentChats, selectChats } from "./attention";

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
  waitingOn: 0,
  automationId: null as string | null,
  background: false,
});

describe("attentionFromConversations", () => {
  it("does not count a chat waiting on its own work as needing the owner, and passes the wait to the chat row", () => {
    const waiting = { ...conversation("busy", null), waitingOn: 2 };
    const [bot] = attentionFromConversations(new Map([["scout-aaaaaa", [waiting]]]), [{ id: "scout-aaaaaa", name: "Scout", enabled: true }]);
    expect(bot).toMatchObject({ permission: 0, error: 0, open: 1 });
    expect(needingYou([bot])).toBe(0);
    expect(recentChats(new Map([["scout-aaaaaa", [waiting]]]), [{ id: "scout-aaaaaa", name: "Scout", enabled: true }]).chats[0].waitingOn).toBe(2);
  });
  it("carries unread attention through the sidebar feed and retains it ahead of the cap", () => {
    const result = recentChats(new Map([["scout-aaaaaa", [{ ...conversation("new", null, "2026-12-05T10:00:00Z") }, { ...conversation("unread", null), requiresAttention: true, attentionReason: "finished" as const }]]]), [{ id: "scout-aaaaaa", name: "Scout", enabled: true }], 1);
    expect(result.chats).toHaveLength(1);
    expect(result.chats[0]).toMatchObject({ agentId: "unread", requiresAttention: true, attentionReason: "finished" });
  });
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
  it("sorts by recency before applying the cap and keeps old chats", () => {
    const byBot = new Map([["scout-aaaaaa", [conversation("old-approval", "permission", "2026-11-01T00:00:00Z"), conversation("middle", null, "2026-12-02T12:00:00Z"), conversation("latest", null, "2026-12-03T11:00:00Z")]]]);
    const result = recentChats(byBot, [{ id: "scout-aaaaaa", name: "Scout", enabled: true }], 2, { sort: "recent" });
    expect(result.chats.map((chat) => chat.agentId)).toEqual(["latest", "middle"]);
    expect(result.total).toBe(3);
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

  it("always keeps chats that need you, even past the cap", () => {
    const scout = { id: "scout-aaaaaa", name: "Scout", enabled: true, avatar };
    const many = Array.from({ length: 31 }, (_, index) => conversation(`n${index}`, null, `2026-11-29T10:${String(30 - index).padStart(2, "0")}:00Z`));
    const oldWaiting = conversation("old", "permission", "2026-11-01T00:00:00Z");
    const { chats, total } = recentChats(new Map([["scout-aaaaaa", [...many, oldWaiting]]]), [scout], 30);
    expect(chats).toHaveLength(30);
    expect(chats[0].agentId).toBe("old");
    expect(total).toBe(32);
  });

  it("lists chats whose agent is not loaded, which Paseo reports as closed, and leaves out archived ones", () => {
    const scout = { id: "scout-aaaaaa", name: "Scout", enabled: true, avatar };
    const unloaded = { ...conversation("home", null, "2026-11-30T00:00:00Z"), status: "closed" as const };
    const archived = conversation("done", null, "2026-11-30T01:00:00Z", true);
    const { chats, total } = recentChats(new Map([["scout-aaaaaa", [unloaded, archived]]]), [scout]);
    expect(chats.map((chat) => chat.agentId)).toEqual(["home"]);
    expect(total).toBe(1);
  });
});

describe("one row per automation", () => {
  const scout = { id: "scout-aaaaaa", name: "Scout", enabled: true, avatar };
  const run = (agentId: string, updatedAt: string, fields: Record<string, unknown> = {}) => ({ ...conversation(agentId, null, updatedAt), automationId: "weekly-build", background: false, workspaceId: "own", title: `Weekly Build Update · ${agentId}`, ...fields });

  it("shows 3 runs of one automation as 1 row named after the newest run, and counts the row once", () => {
    const byBot = new Map([["scout-aaaaaa", [run("dec-21", "2026-12-21T04:00:00Z"), run("dec-14", "2026-12-14T04:00:00Z"), run("dec-07", "2026-12-07T04:00:00Z", { workspaceId: "old-week" }), conversation("chat", null, "2026-12-20T00:00:00Z")]]]);
    const { chats, total } = recentChats(byBot, [scout], undefined, undefined, new Map([["weekly-build", "Weekly Build Update"]]));
    expect(chats.map((chat) => chat.agentId)).toEqual(["dec-21", "chat"]);
    expect(chats[0]).toMatchObject({ title: "Weekly Build Update", automationId: "weekly-build", runs: 3, runIds: ["dec-21", "dec-14", "dec-07"], workspaceId: "own", olderWorkspaces: [{ workspaceId: "old-week", agentId: "dec-07" }] });
    expect(total).toBe(4);
  });

  it("finds the newest run whatever order the runs arrive in", () => {
    const byBot = new Map([["scout-aaaaaa", [run("dec-21", "2026-12-21T04:00:00Z", { workspaceId: "old-week" }), run("dec-22", "2026-12-22T16:45:00Z")]]]);
    expect(recentChats(byBot, [scout]).chats).toMatchObject([{ agentId: "dec-22", workspaceId: "own", updatedAt: "2026-12-22T16:45:00Z", olderWorkspaces: [{ workspaceId: "old-week", agentId: "dec-21" }] }]);
  });

  it("shows a failed run over newer finished runs, until a newer run also needs the owner", () => {
    const byBot = new Map([["scout-aaaaaa", [run("newer", "2026-12-21T04:00:00Z"), run("failed", "2026-12-14T04:00:00Z", { needsYou: "error" })]]]);
    expect(recentChats(byBot, [scout]).chats).toMatchObject([{ agentId: "failed", needsYou: "error", runs: 2 }]);
  });

  it("keeps background runs as rows of their own, since they have no tab to open", () => {
    const byBot = new Map([["scout-aaaaaa", [run("tab", "2026-12-21T04:00:00Z"), run("hidden-1", "2026-12-20T04:00:00Z", { background: true }), run("hidden-2", "2026-12-19T04:00:00Z", { background: true })]]]);
    expect(recentChats(byBot, [scout]).chats.map((chat) => chat.agentId)).toEqual(["tab", "hidden-1", "hidden-2"]);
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

describe("pinned chats", () => {
  const row = (agentId: string, updatedAt: string, fields: Record<string, unknown> = {}) => ({ agentId, botId: "b", botName: "Scout", avatar: { mascot: "spark", color: "#aabbcc" }, title: null, status: "idle", needsYou: null, updatedAt, source: "app", workspaceId: null, provider: "", model: null, pending: 0, waitingOn: 0, pinned: false, pinnedAt: null, ...fields }) as never;
  it("come first in both orders and are never cut by the limit", () => {
    const chats = [row("new", "2026-12-05"), row("pin", "2026-12-01", { pinned: true, pinnedAt: "2026-12-01T00:00:00Z" }), row("ask", "2026-12-03", { needsYou: "permission" }), row("mid", "2026-12-04")];
    expect(selectChats(chats, { sort: "attention" }, 2).chats.map((chat: { agentId: string }) => chat.agentId)).toEqual(["pin", "ask"]);
    expect(selectChats(chats, { sort: "recent" }, 2).chats.map((chat: { agentId: string }) => chat.agentId)).toEqual(["pin", "new"]);
  });
});
