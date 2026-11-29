import { describe, expect, it } from "vitest";
import { attentionFromConversations, AttentionFeed } from "./attention";

const conversation = (agentId: string, needsYou: "permission" | "error" | null, updatedAt = "2026-11-29T10:00:00Z", archived = false) => ({
  agentId,
  workspaceId: null,
  title: null,
  status: "idle" as const,
  needsYou,
  archived,
  updatedAt,
});

describe("attentionFromConversations", () => {
  it("lists only bots with a conversation that needs you, newest first, with names", () => {
    const byBot = new Map([
      ["scout-aaaaaa", [conversation("a1", "permission", "2026-11-29T09:00:00Z"), conversation("a2", null)]],
      ["reviewer-bbbbbb", [conversation("b1", "error", "2026-11-29T11:00:00Z"), conversation("b2", "permission", "2026-11-29T10:30:00Z")]],
      ["quiet-cccccc", [conversation("c1", null)]],
    ]);
    const names = new Map([["scout-aaaaaa", "Scout"], ["reviewer-bbbbbb", "Reviewer"], ["quiet-cccccc", "Quiet"]]);
    expect(attentionFromConversations(byBot, names)).toEqual([
      { botId: "reviewer-bbbbbb", name: "Reviewer", permission: 1, error: 1 },
      { botId: "scout-aaaaaa", name: "Scout", permission: 1, error: 0 },
    ]);
  });

  it("skips bots that no longer exist", () => {
    const byBot = new Map([["gone-dddddd", [conversation("d1", "permission")]]]);
    expect(attentionFromConversations(byBot, new Map())).toEqual([]);
  });
});

describe("AttentionFeed", () => {
  it("sends the current list to a new subscriber and pushes only changes", async () => {
    let result = [{ botId: "scout-aaaaaa", name: "Scout", permission: 1, error: 0 }];
    const feed = new AttentionFeed(async () => result);
    const seen: unknown[] = [];
    const stop = await feed.subscribe((bots) => seen.push(bots));
    await feed.refresh();
    result = [];
    await feed.refresh();
    expect(seen).toEqual([[{ botId: "scout-aaaaaa", name: "Scout", permission: 1, error: 0 }], []]);
    stop();
    result = [{ botId: "x-aaaaaa", name: "X", permission: 0, error: 1 }];
    await feed.refresh();
    expect(seen).toHaveLength(2);
  });

  it("reads fresh for a subscriber that arrives after everyone left, instead of sending the old list", async () => {
    let result = [{ botId: "scout-aaaaaa", name: "Scout", permission: 1, error: 0 }];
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
      return [{ botId: "scout-aaaaaa", name: "Scout", permission: 1, error: 0 }];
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
