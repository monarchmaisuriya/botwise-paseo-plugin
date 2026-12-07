import { afterEach, expect, it, vi } from "vitest";
import { LiveConversations } from "./live-conversations";

afterEach(() => vi.useRealTimers());

it("fails explicitly when bootstrap reconciliation exceeds its bounded change set", async () => {
  vi.useFakeTimers();
  let observer: Observer;
  const first = { entries: [], pageInfo: { hasMore: true, nextCursor: "older" } };
  const log = vi.fn();
  const subscription = { subscribe: (value: Observer) => { observer = value; value.snapshot(first); return () => {}; }, release: async () => {} };
  const list = async (options: { subscribe?: unknown }) => options.subscribe ? { ...first, subscription } : new Promise(() => {});
  const source = new LiveConversations({ agents: { list } } as never, () => {}, log);
  await vi.advanceTimersByTimeAsync(0);
  Array.from({ length: 1001 }, (_, id) => observer!.update({ type: "agent_update", payload: { kind: "upsert", agent: { ...agent(String(id)), metadata: {} } } }));
  await expect(source.read()).rejects.toThrow("1000-agent reconciliation limit");
  expect(source.failed).toBe(true);
  source.dispose();
});

const agent = (id: string, status = "idle") => ({ id, title: id, updatedAt: "2026-12-07T00:00:00Z", archivedAt: null, status, pendingPermissions: [], metadata: { botwise: { botId: "test-aaaaaa" } } });
type Snapshot = { entries: { agent: ReturnType<typeof agent> }[]; pageInfo: { hasMore: boolean; nextCursor?: string } };
type Observer = { snapshot(value: Snapshot): void; update(message: unknown): void; error(error: unknown): void };

it("keeps live upserts and removals over older bootstrap pages", async () => {
  vi.useFakeTimers();
  let observer: Observer;
  let finishPage: (page: Snapshot) => void = () => {};
  const first = { entries: [{ agent: agent("chat") }], pageInfo: { hasMore: true, nextCursor: "older" } };
  const subscription = { subscribe: (value: Observer) => { observer = value; value.snapshot(first); return () => {}; }, release: vi.fn(async () => {}) };
  const list = vi.fn(async (options: { subscribe?: unknown }) => options.subscribe ? { ...first, subscription } : new Promise<Snapshot>((resolve) => { finishPage = resolve; }));
  const source = new LiveConversations({ agents: { list } } as never, () => {});
  await vi.advanceTimersByTimeAsync(0);
  observer!.update({ type: "agent_update", payload: { kind: "upsert", agent: agent("chat", "running") } });
  observer!.update({ type: "agent_update", payload: { kind: "remove", agentId: "removed" } });
  finishPage({ entries: [{ agent: agent("chat") }, { agent: agent("removed") }], pageInfo: { hasMore: false } });
  expect((await source.read()).get("test-aaaaaa")).toMatchObject([{ agentId: "chat", status: "running" }]);
  source.dispose();
});

it("replaces reconnect snapshots and ignores completion of an older generation", async () => {
  vi.useFakeTimers();
  let observer: Observer;
  let finishPage: (page: Snapshot) => void = () => {};
  const first = { entries: [{ agent: agent("old") }], pageInfo: { hasMore: true, nextCursor: "older" } };
  const subscription = { subscribe: (value: Observer) => { observer = value; value.snapshot(first); return () => {}; }, release: vi.fn(async () => {}) };
  const list = vi.fn(async (options: { subscribe?: unknown }) => options.subscribe ? { ...first, subscription } : new Promise<Snapshot>((resolve) => { finishPage = resolve; }));
  const changed = vi.fn();
  const source = new LiveConversations({ agents: { list } } as never, changed);
  await vi.advanceTimersByTimeAsync(0);
  observer!.snapshot({ entries: [{ agent: agent("new", "running") }], pageInfo: { hasMore: false } });
  await source.read();
  finishPage({ entries: [{ agent: agent("stale") }], pageInfo: { hasMore: false } });
  await vi.advanceTimersByTimeAsync(0);
  expect((await source.read()).get("test-aaaaaa")).toMatchObject([{ agentId: "new", status: "running" }]);
  expect(changed).toHaveBeenCalledTimes(1);
  source.dispose();
});

it("releases a late registration after disposal without observing or publishing", async () => {
  let finish: (value: unknown) => void = () => {};
  const subscribe = vi.fn(), release = vi.fn(async () => {}), changed = vi.fn();
  const list = () => new Promise((resolve) => { finish = resolve; });
  const source = new LiveConversations({ agents: { list } } as never, changed);
  source.dispose();
  finish({ subscription: { subscribe, release } });
  await Promise.resolve();
  expect(release).toHaveBeenCalledTimes(1);
  expect(subscribe).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
});

it("logs a failed observation and rejects the initial read rather than claiming an empty snapshot", async () => {
  const log = vi.fn();
  const source = new LiveConversations({ agents: { list: async () => { throw new Error("observation denied"); } } } as never, () => {}, log);
  await expect(source.read()).rejects.toThrow("observation denied");
  expect(log).toHaveBeenCalledWith("botwise: live agent observation failed: observation denied");
  source.dispose();
});

it("publishes empty reconnect snapshots and removes unbound chats", async () => {
  let observer: Observer;
  const snapshot = { entries: [{ agent: agent("chat") }], pageInfo: { hasMore: false } };
  const subscription = { subscribe: (value: Observer) => { observer = value; value.snapshot(snapshot); return () => {}; }, release: vi.fn(async () => {}) };
  const source = new LiveConversations({ agents: { list: async () => ({ ...snapshot, subscription }) } } as never, () => {});
  await source.read();
  observer!.update({ type: "agent_update", payload: { kind: "upsert", agent: { ...agent("chat"), metadata: {} } } });
  expect(await source.read()).toEqual(new Map());
  observer!.snapshot({ entries: [], pageInfo: { hasMore: false } });
  expect(await source.read()).toEqual(new Map());
  source.dispose();
  observer!.update({ type: "agent_update", payload: { kind: "upsert", agent: agent("late") } });
  expect(await source.read()).toEqual(new Map());
});
