import { expect, it, vi } from "vitest";
import { createAttentionFeed } from "./rpc";
import { chatsSubscription } from "../shared/bots";

it("keeps simultaneous device sort orders independent and never hides old chats", async () => {
  let subscribe: (input: unknown, context: unknown) => void = () => { throw new Error("No chat handler"); };
  const server = { handle: (contract: unknown, handler: typeof subscribe) => { if (contract === chatsSubscription) subscribe = handler; } };
  const agent = (id: string, updatedAt: string, permissions: unknown[] = []) => ({ agent: { id, updatedAt, archivedAt: null, status: "idle", pendingPermissions: permissions, metadata: { botwise: { botId: "test-aaaaaa" } } } });
  const list = vi.fn(async () => ({ entries: [agent("old", "2026-11-01T00:00:00Z", [{ id: "request", kind: "tool", name: "test", description: "test", actions: [] }]), agent("latest", "2026-12-02T12:00:00Z")], pageInfo: { hasMore: false } }));
  const paseo = { agents: { list } };
  const feed = createAttentionFeed(server as never, async () => ({ bots: { list: async () => [{ id: "test-aaaaaa", name: "Test", enabled: true }] }, items: { list: async () => [] } }) as never);
  const first: unknown[] = [], second: unknown[] = [];
  const firstAbort = new AbortController(), secondAbort = new AbortController();
  subscribe({ sort: "attention" }, { paseo, push: async (value: unknown) => { first.push(value); }, signal: firstAbort.signal });
  subscribe({ sort: "recent" }, { paseo, push: async (value: unknown) => { second.push(value); }, signal: secondAbort.signal });
  await vi.waitFor(() => expect(second.length).toBeGreaterThan(0));
  expect(first.at(-1)).toMatchObject({ total: 2, chats: [{ agentId: "old" }, { agentId: "latest" }] });
  expect(second.at(-1)).toMatchObject({ total: 2, chats: [{ agentId: "latest" }, { agentId: "old" }] });
  feed.dispose();
  firstAbort.abort(); secondAbort.abort();
});
