import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_FILE_CHARS, MAX_NOTE_CHARS } from "../shared/bots";
import { BotNotFoundError, BotStore, StaleRevisionError } from "./store";

const input = { name: "Scout", purpose: "Triage bugs", provider: "codex", model: "gpt-6-luna", modeId: null, cwd: "/tmp", enabled: true };

let root: string;
let store: BotStore;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "bots-store-"));
  store = new BotStore(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("BotStore", () => {
  it("creates a bot with its two Markdown files and lists it", async () => {
    const bot = await store.save(input);
    expect(bot.id).toMatch(/^scout-[a-z2-7]{6}$/);
    expect(await store.list()).toEqual([bot]);
    const soul = await store.readFile(bot.id, "soul");
    expect(soul.text).toContain("Scout");
    expect((await store.readFile(bot.id, "memory")).text).toBe("");
    expect(await readdir(join(root, "bots", bot.id))).toEqual(["MEMORY.md", "SOUL.md", "bot.json"]);
  });

  it("updates fields but keeps id and creation time", async () => {
    const bot = await store.save(input);
    const updated = await store.save({ ...input, id: bot.id, name: "Scout 2", enabled: false });
    expect(updated).toMatchObject({ id: bot.id, name: "Scout 2", enabled: false, createdAt: bot.createdAt });
  });

  it("rejects an update to a bot that does not exist", async () => {
    await expect(store.save({ ...input, id: "ghost-aaaaaa" })).rejects.toBeInstanceOf(BotNotFoundError);
  });

  it("rejects ids that could leave the data folder", async () => {
    for (const id of ["../x-aaaaaa", "a/b-aaaaaa", "", "Scout-aaaaaa"]) {
      await expect(store.get(id)).rejects.toThrow(/Expected a bot id/);
    }
  });

  it("rejects an empty name", async () => {
    await expect(store.save({ ...input, name: "  " })).rejects.toThrow(/Name is required/);
  });

  it("saves a file only with the current revision", async () => {
    const bot = await store.save(input);
    const soul = await store.readFile(bot.id, "soul");
    const revision = await store.saveFile(bot.id, "soul", "Be brief.", soul.revision);
    expect((await store.readFile(bot.id, "soul")).text).toBe("Be brief.");
    await expect(store.saveFile(bot.id, "soul", "Overwrite", soul.revision)).rejects.toBeInstanceOf(StaleRevisionError);
    expect((await store.readFile(bot.id, "soul")).revision).toBe(revision);
  });

  it("detects an edit made on disk as a stale revision", async () => {
    const bot = await store.save(input);
    const memory = await store.readFile(bot.id, "memory");
    await writeFile(join(root, "bots", bot.id, "MEMORY.md"), "edited in an editor");
    await expect(store.saveFile(bot.id, "memory", "app text", memory.revision)).rejects.toBeInstanceOf(StaleRevisionError);
  });

  it("rejects a file over the limit", async () => {
    const bot = await store.save(input);
    const { revision } = await store.readFile(bot.id, "soul");
    await expect(store.saveFile(bot.id, "soul", "x".repeat(MAX_FILE_CHARS + 1), revision)).rejects.toThrow(/limit is 32,000/);
  });

  it("appends a dated memory note and enforces note and file limits", async () => {
    const bot = await store.save(input);
    await store.appendMemory(bot.id, "The CI flake is in auth.test.ts", new Date("2026-11-29T10:00:00Z"));
    await store.appendMemory(bot.id, "Second note", new Date("2026-11-30T10:00:00Z"));
    expect((await store.readFile(bot.id, "memory")).text).toBe("- 2026-11-29: The CI flake is in auth.test.ts\n- 2026-11-30: Second note\n");
    await expect(store.appendMemory(bot.id, "x".repeat(MAX_NOTE_CHARS + 1))).rejects.toThrow(/1,000/);
    await expect(store.appendMemory(bot.id, "   ")).rejects.toThrow(/empty/);
  });

  it("serializes concurrent appends so none is lost", async () => {
    const bot = await store.save(input);
    await Promise.all(Array.from({ length: 20 }, (_, i) => store.appendMemory(bot.id, `note ${i}`)));
    const lines = (await store.readFile(bot.id, "memory")).text.trim().split("\n");
    expect(lines).toHaveLength(20);
  });

  it("moves a removed bot to trash instead of deleting it", async () => {
    const bot = await store.save(input);
    const trashedTo = await store.remove(bot.id, new Date("2026-11-29T10:00:00Z"));
    expect(trashedTo).toBe(join(root, "trash", `${bot.id}-20261129T100000Z`));
    expect(JSON.parse(await readFile(join(trashedTo, "bot.json"), "utf8")).id).toBe(bot.id);
    expect(await store.list()).toEqual([]);
    await expect(store.get(bot.id)).rejects.toBeInstanceOf(BotNotFoundError);
  });

  it("fails loudly, naming the file, when a bot.json is unreadable", async () => {
    const bot = await store.save(input);
    await writeFile(join(root, "bots", bot.id, "bot.json"), "{ not json");
    await expect(store.list()).rejects.toThrow(join(root, "bots", bot.id, "bot.json"));
  });
});
