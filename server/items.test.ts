import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_CLOSED_KEPT } from "../shared/items";
import { ItemStore } from "./items";
import { BotStore } from "./store";

const input = { name: "Scout", purpose: "Triage bugs", provider: "codex", model: "gpt-6-luna", modeId: null, cwd: "/tmp", enabled: true };
let root: string;
let bots: BotStore;
let items: ItemStore;
let botId: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "bots-items-"));
  bots = new BotStore(root);
  items = new ItemStore(bots);
  botId = (await bots.save(input)).id;
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("ItemStore", () => {
  it("rejects a blank normalized title without changing the saved ledger", async () => {
    await items.add(botId, { title: "Keep this", chatId: null });
    const path = join(bots.dir(botId), "items.json");
    const before = await readFile(path, "utf8");
    await expect(items.add(botId, { title: "  \t ", chatId: null })).rejects.toThrow();
    expect(await readFile(path, "utf8")).toBe(before);
    expect((await items.list(botId))[0].title).toBe("Keep this");
  });
  it("rejects a whitespace question without changing the saved ledger", async () => {
    await items.add(botId, { title: "Keep this", chatId: null });
    const path = join(bots.dir(botId), "items.json");
    const before = await readFile(path, "utf8");
    await expect(items.set(botId, 1, { asks: [{ text: "  ", options: [], recommended: null }] }, "bot")).rejects.toThrow();
    expect(await readFile(path, "utf8")).toBe(before);
  });
  it("numbers items per bot and starts them Planned", async () => {
    const first = await items.add(botId, { title: "Fix Safari pay tap", doneMeans: "First tap works", chatId: "agent-1" });
    const second = await items.add(botId, { title: "Flaky e2e", status: "working", chatId: null });
    expect([first.number, second.number]).toEqual([1, 2]);
    expect(first).toMatchObject({ status: "planned", doneMeans: "First tap works", chatId: "agent-1" });
    expect(first.events[0]).toMatchObject({ by: "bot", kind: "made" });
    await expect(items.add(botId, { title: "x", status: "done", chatId: null })).rejects.toThrow("starts Planned or In progress");
  });

  it("asks the owner with options and a recommendation, then an answer moves it to In progress", async () => {
    await items.add(botId, { title: "Ship the fix", chatId: "agent-1" });
    const asked = await items.set(botId, 1, { comment: "The fix is ready in #1287.", asks: [{ text: "Ship to everyone, or behind a flag?", options: [{ label: "Behind a flag", detail: null }, { label: "To everyone", detail: null }], recommended: 0 }] }, "bot");
    expect(asked.status).toBe("needs_you");
    expect(asked.questions[0]).toMatchObject({ text: "Ship to everyone, or behind a flag?", recommended: 0, answer: null });
    const answered = await items.answer(botId, 1, asked.questions[0].id, "Behind a flag");
    expect(answered.status).toBe("working");
    expect(answered.questions[0].answer).toBe("Behind a flag");
    expect(answered.events.map((e) => e.kind)).toEqual(["made", "comment", "asked", "status", "answered", "status"]);
  });

  it("keeps Needs you until every question is answered, and replaces unanswered questions", async () => {
    await items.add(botId, { title: "Two decisions", chatId: null });
    await items.set(botId, 1, { asks: [{ text: "First?", options: [], recommended: null }] }, "bot");
    const replaced = await items.set(botId, 1, { asks: [{ text: "A?", options: [], recommended: null }, { text: "B?", options: [], recommended: null }] }, "bot");
    expect(replaced.questions.map((q) => q.text)).toEqual(["A?", "B?"]);
    const once = await items.answer(botId, 1, replaced.questions[0].id, "yes");
    expect(once.status).toBe("needs_you");
    expect((await items.answer(botId, 1, null, "no")).status).toBe("working");
  });

  it("requires a note for Waiting and a reason for Canceled, and records closing", async () => {
    await items.add(botId, { title: "Deploy", chatId: null });
    await expect(items.set(botId, 1, { status: "waiting" }, "bot")).rejects.toThrow("note");
    expect((await items.set(botId, 1, { status: "waiting", wait: "CI on #47193; a wait wakes me" }, "bot")).wait).toBe("CI on #47193; a wait wakes me");
    await expect(items.set(botId, 1, { status: "canceled" }, "bot")).rejects.toThrow("reason");
    const canceled = await items.set(botId, 1, { status: "canceled", reason: "Not needed" }, "owner");
    expect(canceled).toMatchObject({ status: "canceled", closeNote: "Not needed", wait: null });
    expect(canceled.closedAt).not.toBeNull();
  });

  it("refuses questions with another status and a recommendation outside the options", async () => {
    await items.add(botId, { title: "x", chatId: null });
    await expect(items.set(botId, 1, { status: "done", asks: [{ text: "Q?", options: [], recommended: null }] }, "bot")).rejects.toThrow("Needs you");
    await expect(items.set(botId, 1, { asks: [{ text: "Q?", options: [{ label: "A", detail: null }], recommended: 3 }] }, "bot")).rejects.toThrow("recommended");
  });

  it("links without duplicates and reports unknown items", async () => {
    await items.add(botId, { title: "x", chatId: null });
    await items.link(botId, 1, [{ kind: "worker", ref: "agent-9", title: "Fix tap" }]);
    const linked = await items.link(botId, 1, [{ kind: "worker", ref: "agent-9", title: "Fix tap" }]);
    expect(linked.links).toHaveLength(1);
    await expect(items.get(botId, 7)).rejects.toThrow("No item #7");
  });

  it("keeps the newest closed items and every open one", async () => {
    const template = await items.add(botId, { title: "template", chatId: null });
    const closed = Array.from({ length: MAX_CLOSED_KEPT + 3 }, (_, index) => ({ ...template, number: index + 1, title: `t${index}`, status: "done", closedAt: new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString() }));
    await writeFile(join(bots.dir(botId), "items.json"), JSON.stringify({ counter: closed.length, items: closed }));
    await items.add(botId, { title: "open", chatId: null });
    const all = await items.list(botId);
    expect(all.filter((item) => item.status === "done")).toHaveLength(MAX_CLOSED_KEPT);
    expect(all.some((item) => item.title === "t0")).toBe(false);
    expect(all.some((item) => item.title === "open")).toBe(true);
  });

  it("marks quiet open items stale, never Needs you", () => {
    const old = { status: "working", updatedAt: "2026-11-01T00:00:00Z", number: 1 } as never;
    const asking = { status: "needs_you", updatedAt: "2026-11-01T00:00:00Z", number: 2 } as never;
    expect([...ItemStore.stale([old, asking], 7, Date.parse("2026-12-01T00:00:00Z"))]).toEqual([1]);
    expect(ItemStore.stale([old], null).size).toBe(0);
  });
});
