import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BotStore } from "./store";
import { MemoryFiles, memoryForPrompt, PROMPT_MEMORY_CHARS, PROMPT_MEMORY_LINES } from "./memory-files";

let root: string;
let bots: BotStore;
let files: MemoryFiles;
let botId: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "botwise-memory-"));
  bots = new BotStore(root);
  files = new MemoryFiles(bots);
  botId = (await bots.save({ name: "Scout", purpose: "x", provider: "claude", model: "m", modeId: null, cwd: "/scratch", enabled: true })).id;
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("memory in the prompt", () => {
  it(`keeps the first ${PROMPT_MEMORY_LINES} lines and says the rest is cut`, () => {
    const text = Array.from({ length: 300 }, (_, i) => `- fact ${i}`).join("\n");
    const shown = memoryForPrompt(text);
    expect(shown.split("\n").filter((line) => line.startsWith("- fact"))).toHaveLength(PROMPT_MEMORY_LINES);
    expect(shown).toContain("100 more lines");
  });
  it(`keeps at most ${PROMPT_MEMORY_CHARS} characters, cut at a line end`, () => {
    const text = Array.from({ length: 150 }, (_, i) => `- ${String(i).padStart(3, "0")} ${"x".repeat(300)}`).join("\n");
    const shown = memoryForPrompt(text);
    expect(shown.length).toBeLessThanOrEqual(PROMPT_MEMORY_CHARS + 200);
    expect(shown.split("\n").filter((line) => line.startsWith("- ")).every((line) => line.endsWith("x"))).toBe(true);
    expect(shown).toContain("more lines");
  });
  it("cuts a first line longer than the budget instead of dropping everything", () => {
    const shown = memoryForPrompt(`- ${"y".repeat(30_000)}\n- short`);
    expect(shown.startsWith("- yyy")).toBe(true);
    expect(shown).toContain("1 more lines");
  });
  it("leaves a short memory unchanged", () => {
    expect(memoryForPrompt("- one\n- two")).toBe("- one\n- two");
  });
});

describe("topic files", () => {
  it("saves, lists and reads topics by a safe name", async () => {
    await files.saveTopic(botId, "release-process", "Ship on Tuesdays.");
    expect(await files.topics(botId)).toEqual([{ name: "release-process", chars: 18 }]);
    expect(await files.readTopic(botId, "release-process")).toBe("Ship on Tuesdays.\n");
  });
  it("refuses names that could leave the topics folder", async () => {
    for (const name of ["../soul", "a/b", ".hidden", "", "x".repeat(65)]) await expect(files.saveTopic(botId, name, "x")).rejects.toThrow("Topic names");
    await expect(files.readTopic(botId, "../bot")).rejects.toThrow("Topic names");
  });
  it("reports a missing topic in words", async () => {
    await expect(files.readTopic(botId, "nope")).rejects.toThrow('No topic "nope"');
  });
});

describe("daily log and search", () => {
  it("appends one line per turn to the day's file and finds it by words", async () => {
    await files.logTurn(botId, { at: new Date("2026-12-17T10:00:00"), chat: "Release chat", text: "Shipped v2.4 to staging" });
    await files.logTurn(botId, { at: new Date("2026-12-17T11:00:00"), chat: "Other", text: "Answered a question\nabout billing" });
    const day = await readFile(join(bots.dir(botId), "memory", "log", "2026-12-17.md"), "utf8");
    expect(day.trim().split("\n")).toHaveLength(2);
    expect(day).toContain("Answered a question about billing");
    const hits = await files.search(botId, "staging v2.4");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ day: "2026-12-17", line: expect.stringContaining("Release chat") });
    expect(await files.search(botId, "nothing like this")).toEqual([]);
  });
  it("returns at most 20 hits, newest day first", async () => {
    for (let d = 1; d <= 25; d++) await files.logTurn(botId, { at: new Date(`2026-11-${String(d).padStart(2, "0")}T10:00:00`), chat: "c", text: "deploy done" });
    const hits = await files.search(botId, "deploy");
    expect(hits).toHaveLength(20);
    expect(hits[0].day).toBe("2026-11-25");
  });
});
