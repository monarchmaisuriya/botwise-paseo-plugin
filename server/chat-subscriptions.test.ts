import { afterEach, expect, it, vi } from "vitest";
import { createAttentionFeed } from "./rpc";
import { attentionSubscription, chatsSubscription } from "../shared/bots";

afterEach(() => vi.useRealTimers());

// What Paseo does with a subscription handler's result: a returned cleanup runs once when the signal aborts.
function closesOnAbort(handler: (input: unknown, context: unknown) => unknown) {
  return (input: unknown, context: unknown) => {
    const cleanup = handler(input, context);
    if (typeof cleanup !== "function") return;
    const { signal } = context as { signal: AbortSignal };
    if (signal.aborted) cleanup();
    else signal.addEventListener("abort", () => cleanup(), { once: true });
  };
}

it("publishes initial and changed chats while attention item reads remain unresolved", async () => {
  vi.useFakeTimers();
  const handlers = new Map<unknown, (input: unknown, context: unknown) => void>();
  const server = { handle: (contract: unknown, handler: (input: unknown, context: unknown) => void) => handlers.set(contract, closesOnAbort(handler)) };
  const agent = (status: string) => ({ id: "chat", title: "Report", updatedAt: "2026-12-07T00:00:00Z", archivedAt: null, status, pendingPermissions: [], metadata: { botwise: { botId: "test-aaaaaa" } } });
  const snapshot = { entries: [{ agent: agent("idle") }], pageInfo: { hasMore: false } };
  let update: (message: unknown) => void = () => {};
  const paseo = { agents: { list: async () => ({ ...snapshot, subscription: { subscribe: (observer: { snapshot(value: unknown): void; update(value: unknown): void }) => { update = observer.update; observer.snapshot(snapshot); return () => {}; }, release: async () => {} } }) } };
  const feed = createAttentionFeed(server as never, async () => ({ bots: { list: async () => [{ id: "test-aaaaaa", name: "Test", enabled: true }] }, items: { list: () => new Promise(() => {}) } }) as never);
  const attention = new AbortController(), chats = new AbortController(), seen: unknown[] = [];
  handlers.get(attentionSubscription)!({}, { paseo, push: async () => {}, signal: attention.signal });
  handlers.get(chatsSubscription)!({ sort: "attention" }, { paseo, push: async (value: unknown) => { seen.push(value); }, signal: chats.signal });
  await vi.advanceTimersByTimeAsync(0);
  expect(seen.at(-1)).toMatchObject({ chats: [{ status: "idle" }] });
  update({ type: "agent_update", payload: { kind: "upsert", agent: agent("running") } });
  await vi.advanceTimersByTimeAsync(0);
  expect(seen.at(-1)).toMatchObject({ chats: [{ status: "running" }] });
  attention.abort(); chats.abort(); feed.dispose();
});

it("does not publish obsolete attention work into a replacement consumer lifetime", async () => {
  vi.useFakeTimers();
  let subscribe: (input: unknown, context: unknown) => void = () => {};
  const server = { handle: (contract: unknown, handler: typeof subscribe) => { if (contract === attentionSubscription) subscribe = closesOnAbort(handler); } };
  const snapshot = { entries: [], pageInfo: { hasMore: false } };
  let finishItems: (value: unknown[]) => void = () => {};
  const list = vi.fn().mockResolvedValueOnce({ ...snapshot, subscription: { subscribe: (observer: { snapshot(value: unknown): void }) => { observer.snapshot(snapshot); return () => {}; }, release: async () => {} } }).mockImplementation(() => new Promise(() => {}));
  const paseo = { agents: { list } };
  const feed = createAttentionFeed(server as never, async () => ({ bots: { list: async () => [{ id: "test-aaaaaa", name: "Test", enabled: true }] }, items: { list: () => new Promise((resolve) => { finishItems = resolve; }) } }) as never);
  const first = new AbortController(), second = new AbortController(), seen: unknown[] = [];
  subscribe({}, { paseo, push: async () => {}, signal: first.signal });
  await vi.advanceTimersByTimeAsync(0);
  first.abort();
  subscribe({}, { paseo, push: async (value: unknown) => { seen.push(value); }, signal: second.signal });
  finishItems([]);
  await vi.advanceTimersByTimeAsync(0);
  expect(seen).toEqual([]);
  second.abort(); feed.dispose();
});

it("reestablishes a terminally failed observation on refresh without polling agents", async () => {
  vi.useFakeTimers();
  let subscribe: (input: unknown, context: unknown) => void = () => {};
  let failed: (error: unknown) => void = () => {};
  const server = { handle: (contract: unknown, handler: typeof subscribe) => { if (contract === chatsSubscription) subscribe = closesOnAbort(handler); } };
  const snapshot = { entries: [], pageInfo: { hasMore: false } };
  const list = vi.fn(async () => ({ ...snapshot, subscription: { subscribe: (observer: { snapshot(value: unknown): void; error(error: unknown): void }) => { failed = observer.error; observer.snapshot(snapshot); return () => {}; }, release: async () => {} } }));
  const paseo = { agents: { list } };
  const feed = createAttentionFeed(server as never, async () => ({ bots: { list: async () => [] }, items: { list: async () => [] } }) as never);
  const abort = new AbortController();
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    subscribe({ sort: "attention" }, { paseo, push: async () => {}, signal: abort.signal });
    await vi.advanceTimersByTimeAsync(0);
    failed(new Error("restore refused"));
    await feed.refresh(paseo as never);
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[1]).toMatchObject([{ subscribe: {} }]);
    expect(errors).toHaveBeenCalledWith("botwise: live agent observation failed: restore refused");
  } finally { abort.abort(); feed.dispose(); errors.mockRestore(); }
});

it("recovers an initial observation failure on the next file refresh", async () => {
  vi.useFakeTimers();
  let subscribe: (input: unknown, context: unknown) => void = () => {};
  const server = { handle: (contract: unknown, handler: typeof subscribe) => { if (contract === chatsSubscription) subscribe = closesOnAbort(handler); } };
  const snapshot = { entries: [], pageInfo: { hasMore: false } };
  const list = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ ...snapshot, subscription: { subscribe: (observer: { snapshot(value: unknown): void }) => { observer.snapshot(snapshot); return () => {}; }, release: async () => {} } });
  const paseo = { agents: { list } };
  const feed = createAttentionFeed(server as never, async () => ({ bots: { list: async () => [] }, items: { list: async () => [] } }) as never);
  const abort = new AbortController(), seen: unknown[] = [];
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    subscribe({ sort: "attention" }, { paseo, push: async (value: unknown) => { seen.push(value); }, signal: abort.signal });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(list).toHaveBeenCalledTimes(2);
    expect(seen.at(-1)).toEqual({ chats: [], total: 0 });
  } finally { abort.abort(); feed.dispose(); errors.mockRestore(); }
});

it("shares observation across feed types and releases only after the last consumer leaves", async () => {
  vi.useFakeTimers();
  const handlers = new Map<unknown, (input: unknown, context: unknown) => void>();
  const server = { handle: (contract: unknown, handler: (input: unknown, context: unknown) => void) => handlers.set(contract, closesOnAbort(handler)) };
  const snapshot = { entries: [], pageInfo: { hasMore: false } };
  const release = vi.fn(async () => {});
  const list = vi.fn(async () => ({ ...snapshot, subscription: { subscribe: (observer: { snapshot(value: unknown): void }) => { observer.snapshot(snapshot); return () => {}; }, release } }));
  const paseo = { agents: { list } };
  const feed = createAttentionFeed(server as never, async () => ({ bots: { list: async () => [] }, items: { list: async () => [] } }) as never);
  const first = new AbortController(), second = new AbortController();
  handlers.get(chatsSubscription)!({ sort: "attention" }, { paseo, push: async () => {}, signal: first.signal });
  handlers.get(attentionSubscription)!({}, { paseo, push: async () => {}, signal: second.signal });
  await vi.advanceTimersByTimeAsync(0);
  expect(list).toHaveBeenCalledTimes(1);
  first.abort();
  await vi.advanceTimersByTimeAsync(0);
  expect(release).not.toHaveBeenCalled();
  second.abort();
  await vi.advanceTimersByTimeAsync(0);
  expect(release).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
  feed.dispose();
  expect(release).toHaveBeenCalledTimes(1);
});

it("publishes native state changes twice without hooks or advancing the polling clock", async () => {
  vi.useFakeTimers();
  let subscribe: (input: unknown, context: unknown) => void = () => { throw new Error("No chat handler"); };
  const server = { handle: (contract: unknown, handler: typeof subscribe) => { if (contract === chatsSubscription) subscribe = closesOnAbort(handler); } };
  const agent = (status: string) => ({ id: "chat", title: "Report", updatedAt: "2026-12-07T00:00:00Z", archivedAt: null, status, pendingPermissions: [], metadata: { botwise: { botId: "test-aaaaaa" } } });
  let update: (message: unknown) => void = () => {};
  const release = vi.fn(async () => {});
  const snapshot = { entries: [{ agent: agent("idle") }], pageInfo: { hasMore: false } };
  const list = vi.fn(async () => ({ ...snapshot, subscription: { subscribe: (observer: { snapshot(value: unknown): void; update(message: unknown): void }) => { update = observer.update; observer.snapshot(snapshot); return () => {}; }, release } }));
  const paseo = { agents: { list } };
  const feed = createAttentionFeed(server as never, async () => ({ bots: { list: async () => [{ id: "test-aaaaaa", name: "Test", enabled: true }] }, items: { list: async () => [] } }) as never);
  const seen: unknown[] = [];
  const abort = new AbortController();
  try {
    subscribe({ sort: "attention" }, { paseo, push: async (value: unknown) => { seen.push(value); }, signal: abort.signal });
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1)).toMatchObject({ chats: [{ status: "idle" }] });
    update({ type: "agent_update", payload: { kind: "upsert", agent: agent("running") } });
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1), "native running update must publish before the polling interval").toMatchObject({ chats: [{ status: "running" }] });
    update({ type: "agent_update", payload: { kind: "upsert", agent: agent("idle") } });
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1)).toMatchObject({ chats: [{ status: "idle" }] });
    expect(list).toHaveBeenCalledTimes(1);
  } finally {
    abort.abort();
    feed.dispose();
  }
});

it("keeps simultaneous device sort orders independent and never hides old chats", async () => {
  let subscribe: (input: unknown, context: unknown) => void = () => { throw new Error("No chat handler"); };
  const server = { handle: (contract: unknown, handler: typeof subscribe) => { if (contract === chatsSubscription) subscribe = closesOnAbort(handler); } };
  const agent = (id: string, updatedAt: string, permissions: unknown[] = []) => ({ agent: { id, updatedAt, archivedAt: null, status: "idle", pendingPermissions: permissions, metadata: { botwise: { botId: "test-aaaaaa" } } } });
  const snapshot = { entries: [agent("old", "2026-11-01T00:00:00Z", [{ id: "request", kind: "tool", name: "test", description: "test", actions: [] }]), agent("latest", "2026-12-02T12:00:00Z")], pageInfo: { hasMore: false } };
  const list = vi.fn(async () => ({ ...snapshot, subscription: { subscribe: (observer: { snapshot(value: unknown): void }) => { observer.snapshot(snapshot); return () => {}; }, release: async () => {} } }));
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

it("returns a cleanup that releases the shared observation once, instead of listening for abort itself", async () => {
  vi.useFakeTimers();
  const handlers = new Map<unknown, (input: unknown, context: unknown) => unknown>();
  const server = { handle: (contract: unknown, handler: (input: unknown, context: unknown) => unknown) => handlers.set(contract, handler) };
  const snapshot = { entries: [], pageInfo: { hasMore: false } };
  const release = vi.fn(async () => {});
  const paseo = { agents: { list: async () => ({ ...snapshot, subscription: { subscribe: (observer: { snapshot(value: unknown): void }) => { observer.snapshot(snapshot); return () => {}; }, release } }) } };
  const feed = createAttentionFeed(server as never, async () => ({ bots: { list: async () => [] }, items: { list: async () => [] } }) as never);
  const signal = new AbortController().signal;
  const cleanup = handlers.get(chatsSubscription)!({ sort: "attention" }, { paseo, push: async () => {}, signal });
  expect(cleanup).toBeTypeOf("function");
  await vi.advanceTimersByTimeAsync(0);
  (cleanup as () => void)();
  await vi.advanceTimersByTimeAsync(0);
  expect(release).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
  feed.dispose();
});
