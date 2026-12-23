import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_FILE_CHARS, MAX_NOTE_CHARS } from "../shared/bots";
import { BotNotFoundError, BotStore, StaleRevisionError } from "./store";
import { tidyUp } from "./background";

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
  it("reads a bot file from before 2.24 with fast workers, worker-ended notices on, follow-up off and the notice due", async () => {
    const bot = await store.save(input);
    const path = join(store.dir(bot.id), "bot.json");
    const raw = JSON.parse(await readFile(path, "utf8"));
    for (const key of ["workerMode", "wakeOnEvents", "followUp", "lastFollowUpAt"]) delete raw[key];
    raw.workerModeNoticeAt = "2026-12-01T00:00:00.000Z";
    await writeFile(path, JSON.stringify(raw));
    expect(await store.get(bot.id)).toMatchObject({ workerMode: { kind: "fast" }, wakeOnEvents: true, followUp: { on: false }, lastFollowUpAt: null, workerModeNoticeAt: null });
  });

  it("keeps the notice marker and an owner's Same as chat choice when the file has them", async () => {
    const bot = await store.save(input);
    await store.patch(bot.id, { workerMode: { kind: "chat" } });
    await store.mark(bot.id, { workerModeNoticeAt: "2026-12-17T00:00:00.000Z" });
    expect(await store.get(bot.id)).toMatchObject({ workerMode: { kind: "chat" }, workerModeNoticeAt: "2026-12-17T00:00:00.000Z" });
  });

  it("keeps the Home creation intent through schema-checked marks", async () => {
    const bot = await store.save(input);
    const homeCreation = { agentId: "00000000-0000-4000-8000-000000000001", state: "creating" as const, at: "2026-12-01T10:00:00Z" };
    await store.mark(bot.id, { homeCreation });
    expect((await store.get(bot.id)).homeCreation).toEqual(homeCreation);
    await expect(store.mark(bot.id, { homeCreation: { ...homeCreation, agentId: "not-a-uuid" } })).rejects.toThrow();
    expect((await store.get(bot.id)).homeCreation).toEqual(homeCreation);
  });

  it("invalidates an exact cleanup snapshot across pause and cleanup off-on cycles", async () => {
    const bot = await store.save(input);
    const memory = await store.readFile(bot.id, "memory");
    await store.saveFile(bot.id, "memory", "- A\n- A\n", memory.revision);
    const paused = (await store.beginTidy(bot.id))!;
    await store.patch(bot.id, { enabled: false });
    await store.patch(bot.id, { enabled: true });
    expect(await store.commitTidy(bot.id, "- A\n", paused)).toBe(false);
    const disabled = (await store.beginTidy(bot.id))!;
    await store.patch(bot.id, { tidyUp: { on: false, every: "night" } });
    await store.patch(bot.id, { tidyUp: { on: true, every: "night" } });
    expect(await store.commitTidy(bot.id, "- A\n", disabled)).toBe(false);
    expect((await store.readFile(bot.id, "memory")).text).toBe("- A\n- A\n");
  });

  it("reports committed cleanup honestly if auxiliary history fails and keeps file recovery", async () => {
    const bot = await store.save(input);
    const memory = await store.readFile(bot.id, "memory");
    await store.saveFile(bot.id, "memory", "- A\n- A\n", memory.revision);
    const original = store.writeAtomic.bind(store);
    vi.spyOn(store, "writeAtomic").mockImplementation(async (path, text) => {
      if (path.endsWith("memory-history.json")) throw new Error("Injected history failure");
      await original(path, text);
    });
    await expect(tidyUp({} as never, store, bot)).rejects.toThrow("MEMORY.md was cleaned and its previous version was saved");
    expect((await store.readFile(bot.id, "memory")).text).toBe("- A\n");
    const [version] = await store.history(bot.id, "memory");
    expect(await store.version(bot.id, "memory", version.id)).toBe("- A\n- A\n");
  });

  it("does not create history for a no-op and skips paused or disabled cleanup", async () => {
    const bot = await store.save(input);
    const memory = await store.readFile(bot.id, "memory");
    await store.saveFile(bot.id, "memory", "# Notes\r- A\r- B", memory.revision);
    const history = await store.memoryHistory(bot.id);
    expect((await tidyUp({} as never, store, bot)).status).toBe("succeeded");
    expect(await store.memoryHistory(bot.id)).toEqual(history);
    await store.patch(bot.id, { enabled: false });
    expect((await tidyUp({} as never, store, bot)).status).toBe("skipped");
    await store.patch(bot.id, { enabled: true, tidyUp: { on: false, every: "night" } });
    expect((await tidyUp({} as never, store, bot)).status).toBe("skipped");
  });

  it("tidies exact duplicate lines without a model call and preserves every distinct byte", async () => {
    const bot = await store.save(input);
    const memory = await store.readFile(bot.id, "memory");
    await store.saveFile(bot.id, "memory", "# Rules\r\n- Keep (from A)\r\n\r\n- Keep (from A)\r\n- Keep (from A)\n- Do not keep\n- Keep (from B)\n- Keep (from A)", memory.revision);
    const create = vi.fn(async () => { throw new Error("No model calls permitted"); });
    const result = await tidyUp({ agents: { create } } as never, store, bot);
    expect(result).toMatchObject({ status: "succeeded", agentId: null });
    expect(create).not.toHaveBeenCalled();
    expect((await store.readFile(bot.id, "memory")).text).toBe("# Rules\r\n- Keep (from A)\r\n\r\n- Keep (from A)\n- Do not keep\n- Keep (from B)\n- Keep (from A)");
    const [row] = await store.memoryHistory(bot.id);
    expect(row).toMatchObject({ by: "tidy-up", added: [], removed: ["- Keep (from A)\r"] });
    await store.undoMemory(bot.id, row.id);
    expect((await store.readFile(bot.id, "memory")).text).toBe("# Rules\r\n- Keep (from A)\r\n\r\n- Keep (from A)\r\n- Keep (from A)\n- Do not keep\n- Keep (from B)\n- Keep (from A)");
  });

  it("rejects semantic cleanup at the commit boundary without changing bytes or history", async () => {
    const bot = await store.save(input);
    const memory = await store.readFile(bot.id, "memory");
    await store.saveFile(bot.id, "memory", "# Rules\n- Do not deploy (from owner)\n- Deploy (from chat)\n", memory.revision);
    const snapshot = (await store.beginTidy(bot.id))!;
    const history = await store.memoryHistory(bot.id);
    await expect(store.commitTidy(bot.id, "# Rules\n- Deploy (from chat)\n", snapshot)).rejects.toThrow("exact duplicate");
    expect(await store.readFile(bot.id, "memory")).toEqual(snapshot.memory);
    expect(await store.memoryHistory(bot.id)).toEqual(history);
  });

  it("rejects stale full-form saves without overwriting newer model or identity settings", async () => {
    const original = await store.save(input, new Date("2026-12-01T09:00:00Z"));
    await store.save({ ...input, id: original.id, name: "New owner name" }, new Date("2026-12-01T10:00:00Z"));
    await expect(store.save({ ...input, id: original.id, purpose: "Draft purpose", expectedUpdatedAt: original.updatedAt })).rejects.toThrow("changed elsewhere");
    expect((await store.get(original.id)).name).toBe("New owner name");
  });

  it("discards cleanup after memory was disabled and re-enabled", async () => {
    const bot = await store.save(input);
    await store.appendMemory(bot.id, "Keep release notes short");
    const snapshot = await store.beginTidy(bot.id);
    expect(snapshot).not.toBeNull();
    await store.patch(bot.id, { memoryEnabled: false });
    await store.patch(bot.id, { memoryEnabled: true });
    expect(await store.commitTidy(bot.id, "- Old result\n", snapshot!)).toBe(false);
    expect((await store.readFile(bot.id, "memory")).text).toContain("Keep release notes short");
  });

  it("does not overwrite an owner edit with a stale cleanup result", async () => {
    const bot = await store.save(input);
    const snapshot = await store.beginTidy(bot.id);
    await store.appendMemory(bot.id, "New owner fact");
    expect(await store.commitTidy(bot.id, "- Old result\n", snapshot!)).toBe(false);
    expect((await store.readFile(bot.id, "memory")).text).toContain("New owner fact");
  });

  it("creates a bot with its two Markdown files and lists it", async () => {
    const bot = await store.save(input);
    expect(bot.id).toMatch(/^scout-[a-z2-7]{6}$/);
    expect(await store.list()).toEqual([bot]);
    const soul = await store.readFile(bot.id, "soul");
    expect(soul.text).toContain("Scout");
    expect((await store.readFile(bot.id, "memory")).text).toBe("");
    expect(await readdir(join(root, "bots", bot.id))).toEqual(["MEMORY.md", "SOUL.md", "bot.json", "home"]);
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

  it("records which conversation saved a memory note", async () => {
    const bot = await store.save(input);
    await store.appendMemory(bot.id, "Staging deploys on Fridays", new Date("2026-11-30T10:00:00Z"), "Fix login");
    expect((await store.readFile(bot.id, "memory")).text).toBe("- 2026-11-30: Staging deploys on Fridays (from Fix login)\n");
  });

  it("keeps the replaced text as a version and can read it back", async () => {
    const bot = await store.save(input);
    const first = await store.readFile(bot.id, "soul");
    await store.saveFile(bot.id, "soul", "# Scout v2\n", first.revision, new Date("2026-11-30T10:00:00Z"));
    const versions = await store.history(bot.id, "soul");
    expect(versions).toHaveLength(1);
    expect(versions[0].savedAt).toBe("2026-11-30T10:00:00.000Z");
    expect(versions[0].chars).toBe(first.text.length);
    expect(await store.version(bot.id, "soul", versions[0].id)).toBe(first.text);
    expect(await store.history(bot.id, "memory")).toEqual([]);
  });

  it("restoring a version is a normal save, so it becomes a version too", async () => {
    const bot = await store.save(input);
    const first = await store.readFile(bot.id, "soul");
    const second = await store.saveFile(bot.id, "soul", "# changed\n", first.revision, new Date("2026-11-30T10:00:00Z"));
    const [old] = await store.history(bot.id, "soul");
    await store.saveFile(bot.id, "soul", await store.version(bot.id, "soul", old.id), second, new Date("2026-11-30T10:01:00Z"));
    expect((await store.readFile(bot.id, "soul")).text).toBe(first.text);
    expect(await store.history(bot.id, "soul")).toHaveLength(2);
  });

  it("keeps the newest 20 versions per file", async () => {
    const bot = await store.save(input);
    for (let i = 0; i < 25; i++) await store.appendMemory(bot.id, `note ${i}`, new Date(Date.UTC(2026, 10, 30, 10, i)));
    const versions = await store.history(bot.id, "memory");
    expect(versions).toHaveLength(20);
    expect(await store.version(bot.id, "memory", versions[0].id)).toContain("note 23");
  });

  it("refuses version ids that are malformed or belong to the other file", async () => {
    const bot = await store.save(input);
    await expect(store.version(bot.id, "soul", "../bot")).rejects.toThrow();
    await expect(store.version(bot.id, "soul", "memory-2026-11-30T10-00-00-000Z-ab12")).rejects.toThrow("another file");
    await expect(store.version(bot.id, "soul", "soul-2026-11-30T10-00-00-000Z-ab12")).rejects.toThrow("no longer exists");
  });

  it("starts a new bot from given instructions", async () => {
    const bot = await store.save({ ...input, soul: "# Reviewer\n\nReview pull requests." });
    expect((await store.readFile(bot.id, "soul")).text).toBe("# Reviewer\n\nReview pull requests.\n");
    expect(JSON.parse(await readFile(join(root, "bots", bot.id, "bot.json"), "utf8"))).not.toHaveProperty("soul");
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

describe("BotStore 2.0 fields", () => {
  it("gives a new bot its own home folder, background defaults and first run", async () => {
    const { cwd: _cwd, ...noFolder } = input;
    const bot = await store.save(noFolder);
    expect(bot.cwd).toBe(join(root, "bots", bot.id, "home"));
    expect(bot).toMatchObject({ firstRun: true, lookAround: { on: true, every: "every-4h", weekdaysOnly: true }, tidyUp: { on: true, every: "night" }, avatar: { mascot: "spark" } });
  });

  it("reads a 1.3 bot.json with background runs off and keeps its fields", async () => {
    const bot = await store.save(input);
    const old = { id: bot.id, name: "Scout", purpose: "Triage bugs", provider: "codex", model: "gpt-6-luna", modeId: null, cwd: "/tmp", enabled: true, createdAt: bot.createdAt, updatedAt: bot.updatedAt };
    await writeFile(join(root, "bots", bot.id, "bot.json"), JSON.stringify(old));
    const read = await store.get(bot.id);
    expect(read).toMatchObject({ ...old, firstRun: false, lookAround: { on: false }, tidyUp: { on: false }, homeChatId: null, whoCanAsk: [] });
  });

  it("reads a 0.0.0 picture id as one of today's pictures, and an unknown one as the default", async () => {
    const bot = await store.save(input);
    const path = join(root, "bots", bot.id, "bot.json");
    const saved = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...saved, avatar: { mascot: "B1", color: "#b3dbf4" } }));
    expect((await store.get(bot.id)).avatar).toEqual({ mascot: "bolt", color: "#b3dbf4" });
    await writeFile(path, JSON.stringify({ ...saved, avatar: { mascot: "nope", color: "#b3dbf4" } }));
    expect((await store.get(bot.id)).avatar.mascot).toBe("spark");
  });

  it("patches settings on top of the bot as it is now", async () => {
    const bot = await store.save(input);
    await store.save({ ...input, id: bot.id, name: "Renamed" });
    const patched = await store.patch(bot.id, { enabled: false, whoCanAsk: ["U1"] });
    expect(patched).toMatchObject({ name: "Renamed", enabled: false, whoCanAsk: ["U1"] });
  });

  it("records memory changes and undoes one", async () => {
    const bot = await store.save(input);
    await store.appendMemory(bot.id, "Fact one", new Date("2026-12-01T10:00:00Z"), "Chat A");
    await store.forgetMemory(bot.id, "Fact one (from", { by: "owner", source: null }, new Date("2026-12-01T10:05:00Z"));
    const rows = await store.memoryHistory(bot.id);
    expect(rows.map((row) => row.by)).toEqual(["owner", "chat"]);
    expect(rows[1]).toMatchObject({ source: "Chat A", added: ["- 2026-12-01: Fact one (from Chat A)"], removed: [] });
    await store.undoMemory(bot.id, rows[0].id);
    expect((await store.readFile(bot.id, "memory")).text).toContain("Fact one");
    expect((await store.memoryHistory(bot.id))[0]).toMatchObject({ by: "undo", source: rows[0].id });
  });
});
