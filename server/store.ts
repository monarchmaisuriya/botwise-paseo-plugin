import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { MEMORY_HISTORY_DAYS, type MemoryHistoryRow, memoryHistoryRowSchema } from "../shared/items";
import { LOOK_AROUND_DEFAULTS, TIDY_UP_DEFAULTS, type Bot, type BotPatch, botPatchSchema, type BotFile, type BotInput, botIdSchema, botInputSchema, botSchema, type FileKind, historyIdSchema, MAX_FILE_CHARS, MAX_HISTORY_VERSIONS, MAX_NOTE_CHARS } from "../shared/bots";

const FILE_NAMES: Record<FileKind, string> = { soul: "SOUL.md", memory: "MEMORY.md" };
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

export class BotNotFoundError extends Error {
  constructor(id: string) {
    super(`No bot with id ${id}`);
  }
}

export class StaleRevisionError extends Error {
  constructor() {
    super("This file changed since you opened it. Reload to see the new text.");
  }
}

export function revisionOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function fileLimitProblem(name: string, kind: FileKind, text: string): string | null {
  if (text.length <= MAX_FILE_CHARS) return null;
  return `Bot ${name}: ${FILE_NAMES[kind]} is ${text.length.toLocaleString("en-US")} characters; the limit is ${MAX_FILE_CHARS.toLocaleString("en-US")}. Shorten it and try again.`;
}

function newBotId(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "bot";
  const suffix = Array.from(randomBytes(6), (byte) => BASE32[byte % 32]).join("");
  return `${slug}-${suffix}`;
}

function defaultSoul(name: string, purpose: string): string {
  return `# ${name}\n\n${purpose || "Describe what this bot is for, how it should work, and what it must ask you before doing."}\n`;
}

// "memory-2026-11-30T10-20-30-123Z-ab12" -> "2026-11-30T10:20:30.123Z"
function savedAtOf(version: string): string {
  const match = /-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/.exec(version);
  return match ? `${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z` : "";
}

export type MemoryAuthor = { by: MemoryHistoryRow["by"]; source: string | null };

// Reads a JSON file kept beside a bot's files, or `fallback` when it does not exist yet. A file that exists
// but does not parse fails loudly with its path, as bot.json does.
export async function readJson<T>(path: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return fallback;
    throw error;
  }
  try {
    return schema.parse(JSON.parse(text));
  } catch (error) {
    throw new Error(`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT";
}

// The plugin process is the only writer, so one in-process queue keeps read-modify-write
// operations (memory appends, revision-checked saves) from interleaving.
export class BotStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly root: string) {}

  serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation, operation);
    this.queue = next.catch(() => undefined);
    return next;
  }

  dir(id: string): string {
    return join(this.root, "bots", botIdSchema.parse(id));
  }

  private historyDir(id: string): string {
    return join(this.dir(id), "history");
  }

  // Writes a bot file and keeps the text it replaces as a version, so a bad edit or a bad remembered note can be
  // undone. Versions are named <kind>-<time>-<random> and pruned to the newest MAX_HISTORY_VERSIONS per file.
  private async writeWithHistory(id: string, kind: FileKind, previous: string, next: string, now: Date): Promise<void> {
    if (previous !== "" && previous !== next) {
      const dir = this.historyDir(id);
      await mkdir(dir, { recursive: true });
      const stamp = now.toISOString().replace(/[:.]/g, "-");
      await this.writeAtomic(join(dir, `${kind}-${stamp}-${randomBytes(2).toString("hex")}.md`), previous);
      const versions = (await readdir(dir)).filter((name) => name.startsWith(`${kind}-`) && name.endsWith(".md")).sort();
      for (const old of versions.slice(0, Math.max(0, versions.length - MAX_HISTORY_VERSIONS))) await rm(join(dir, old), { force: true });
    }
    await this.writeAtomic(join(this.dir(id), FILE_NAMES[kind]), next);
  }

  async history(id: string, kind: FileKind): Promise<Array<{ id: string; savedAt: string; chars: number }>> {
    await this.get(id);
    const dir = this.historyDir(id);
    const names = await readdir(dir).catch((error: unknown) => {
      if (isMissing(error)) return [] as string[];
      throw error;
    });
    const versions = names.filter((name) => name.startsWith(`${kind}-`) && name.endsWith(".md")).map((name) => name.slice(0, -3)).filter((name) => historyIdSchema.safeParse(name).success);
    const rows = await Promise.all(
      versions.map(async (version) => ({ id: version, savedAt: savedAtOf(version), chars: (await stat(join(dir, `${version}.md`))).size })),
    );
    return rows.sort((a, b) => b.id.localeCompare(a.id));
  }

  async version(id: string, kind: FileKind, version: string): Promise<string> {
    await this.get(id);
    const name = historyIdSchema.parse(version);
    if (!name.startsWith(`${kind}-`)) throw new Error("That version belongs to another file.");
    return readFile(join(this.historyDir(id), `${name}.md`), "utf8").catch((error: unknown) => {
      if (isMissing(error)) throw new Error("That version no longer exists.");
      throw error;
    });
  }

  async writeAtomic(path: string, text: string): Promise<void> {
    const temp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
    await writeFile(temp, text, "utf8");
    await rename(temp, path);
  }

  async list(): Promise<Bot[]> {
    let ids: string[];
    try {
      ids = await readdir(join(this.root, "bots"));
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
    const bots = await Promise.all(ids.filter((id) => botIdSchema.safeParse(id).success).map((id) => this.get(id)));
    return bots.sort((a, b) => a.name.localeCompare(b.name));
  }

  async get(id: string): Promise<Bot> {
    const path = join(this.dir(id), "bot.json");
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch (error) {
      if (isMissing(error)) throw new BotNotFoundError(id);
      throw error;
    }
    try {
      return botSchema.parse(JSON.parse(text));
    } catch (error) {
      throw new Error(`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  save(input: BotInput, now = new Date()): Promise<Bot> {
    return this.serialize(async () => {
      const fields = botInputSchema.parse(input);
      const stamp = now.toISOString();
      const { soul, templateId, cwd, ...botFields } = fields;
      if (fields.id) {
        const existing = await this.get(fields.id);
        const bot = botSchema.parse({ ...existing, ...botFields, cwd: cwd?.trim() || existing.cwd, id: existing.id, createdAt: existing.createdAt, updatedAt: stamp });
        await this.writeAtomic(join(this.dir(bot.id), "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
        return bot;
      }
      const id = newBotId(fields.name);
      const dir = this.dir(id);
      // Without a working folder the bot works in its own home folder, as an Orca bot does.
      const home = join(dir, "home");
      const bot = botSchema.parse({ lookAround: LOOK_AROUND_DEFAULTS, tidyUp: TIDY_UP_DEFAULTS, ...botFields, cwd: cwd?.trim() || home, id, templateId: templateId ?? null, firstRun: true, createdAt: stamp, updatedAt: stamp });
      await mkdir(home, { recursive: true });
      await this.writeAtomic(join(dir, FILE_NAMES.soul), soul?.trim() ? `${soul.trim()}\n` : defaultSoul(bot.name, bot.purpose));
      await this.writeAtomic(join(dir, FILE_NAMES.memory), "");
      await this.writeAtomic(join(dir, "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
      return bot;
    });
  }

  // One or more settings, applied to the bot as it is now (no lost update from a stale screen).
  patch(id: string, patch: BotPatch, now = new Date()): Promise<Bot> {
    return this.serialize(async () => {
      const bot = botSchema.parse({ ...(await this.get(id)), ...botPatchSchema.parse(patch), updatedAt: now.toISOString() });
      await this.writeAtomic(join(this.dir(id), "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
      return bot;
    });
  }

  // Fields Botwise itself keeps on a bot (Home Chat, first run, when background jobs last ran), never set by
  // the owner's form.
  mark(id: string, patch: Partial<Pick<Bot, "homeChatId" | "firstRun" | "lastLookAt" | "lastTidyAt" | "lastChatAt">>): Promise<Bot> {
    return this.serialize(async () => {
      const bot = botSchema.parse({ ...(await this.get(id)), ...patch });
      await this.writeAtomic(join(this.dir(id), "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
      return bot;
    });
  }

  async readFile(id: string, kind: FileKind): Promise<BotFile> {
    await this.get(id);
    const text = await readFile(join(this.dir(id), FILE_NAMES[kind]), "utf8").catch((error: unknown) => {
      if (isMissing(error)) return "";
      throw error;
    });
    return { text, revision: revisionOf(text) };
  }

  saveFile(id: string, kind: FileKind, text: string, revision: string, now = new Date(), author: MemoryAuthor = { by: "owner", source: null }): Promise<string> {
    return this.serialize(async () => {
      const bot = await this.get(id);
      const problem = fileLimitProblem(bot.name, kind, text);
      if (problem) throw new Error(problem);
      const current = await this.readFile(id, kind);
      if (current.revision !== revision) throw new StaleRevisionError();
      await this.writeWithHistory(id, kind, current.text, text, now);
      if (kind === "memory") await this.recordMemoryChange(id, current.text, text, author, now);
      return revisionOf(text);
    });
  }

  // `source` names the conversation that saved the note, so the owner can trace where a fact came from.
  appendMemory(id: string, note: string, now = new Date(), source?: string): Promise<string> {
    return this.serialize(async () => {
      const line = note.trim().replace(/\s*\n\s*/g, " ");
      if (!line) throw new Error("The note is empty. Write one fact to remember.");
      if (line.length > MAX_NOTE_CHARS) throw new Error(`The note is ${line.length.toLocaleString("en-US")} characters; the limit is ${MAX_NOTE_CHARS.toLocaleString("en-US")}. Save one short fact.`);
      const bot = await this.get(id);
      const current = await this.readFile(id, "memory");
      const prefix = current.text === "" || current.text.endsWith("\n") ? current.text : `${current.text}\n`;
      const words = source?.trim().replace(/\s+/g, " ") ?? "";
      const from = words.length > 40 ? `${words.slice(0, 39)}…` : words;
      const next = `${prefix}- ${now.toISOString().slice(0, 10)}: ${line}${from ? ` (from ${from})` : ""}\n`;
      const problem = fileLimitProblem(bot.name, "memory", next);
      if (problem) throw new Error(problem);
      await this.writeWithHistory(id, "memory", current.text, next, now);
      await this.recordMemoryChange(id, current.text, next, { by: "chat", source: from || null }, now);
      return line;
    });
  }

  // Takes every line stating `fact` out of MEMORY.md (Orca's "Forget").
  forgetMemory(id: string, fact: string, author: MemoryAuthor, now = new Date()): Promise<number> {
    return this.serialize(async () => {
      const needle = fact.trim().toLowerCase();
      // A few letters would match almost every line.
      if (needle.length < 8) throw new Error("Name the fact to forget in a few words (at least 8 characters).");
      const current = await this.readFile(id, "memory");
      const lines = current.text.split("\n");
      const kept = lines.filter((line) => !(line.trim() && line.toLowerCase().includes(needle)));
      const removed = lines.length - kept.length;
      if (removed === 0) return 0;
      const next = kept.join("\n");
      await this.writeWithHistory(id, "memory", current.text, next, now);
      await this.recordMemoryChange(id, current.text, next, author, now);
      return removed;
    });
  }

  // Writes MEMORY.md for a tidy-up or an Undo, recording the change.
  replaceMemory(id: string, text: string, author: MemoryAuthor, now = new Date()): Promise<void> {
    return this.serialize(async () => {
      const bot = await this.get(id);
      const problem = fileLimitProblem(bot.name, "memory", text);
      if (problem) throw new Error(problem);
      const current = await this.readFile(id, "memory");
      if (current.text === text) return;
      await this.writeWithHistory(id, "memory", current.text, text, now);
      await this.recordMemoryChange(id, current.text, text, author, now);
    });
  }

  private memoryHistoryPath(id: string): string {
    return join(this.dir(id), "memory-history.json");
  }

  async memoryHistory(id: string): Promise<MemoryHistoryRow[]> {
    await this.get(id);
    return readJson(this.memoryHistoryPath(id), z.array(memoryHistoryRowSchema), []);
  }

  // One row per change: who made it, which lines came and went, and the whole file before, for Undo.
  // Rows older than MEMORY_HISTORY_DAYS are dropped.
  private async recordMemoryChange(id: string, before: string, after: string, author: MemoryAuthor, now: Date): Promise<void> {
    const beforeLines = before.split("\n").filter((line) => line.trim());
    const afterLines = after.split("\n").filter((line) => line.trim());
    const row: MemoryHistoryRow = {
      id: randomBytes(6).toString("hex"),
      at: now.toISOString(),
      by: author.by,
      source: author.source,
      added: afterLines.filter((line) => !beforeLines.includes(line)),
      removed: beforeLines.filter((line) => !afterLines.includes(line)),
      before,
    };
    const cutoff = now.getTime() - MEMORY_HISTORY_DAYS * 86_400_000;
    const rows = (await readJson(this.memoryHistoryPath(id), z.array(memoryHistoryRowSchema), [])).filter((old) => Date.parse(old.at) >= cutoff);
    await this.writeAtomic(this.memoryHistoryPath(id), `${JSON.stringify([row, ...rows], null, 2)}\n`);
  }

  async undoMemory(id: string, rowId: string, now = new Date()): Promise<void> {
    const row = (await this.memoryHistory(id)).find((candidate) => candidate.id === rowId);
    if (!row) throw new Error("That change is no longer in the history.");
    await this.replaceMemory(id, row.before, { by: "undo", source: rowId }, now);
  }

  remove(id: string, now = new Date()): Promise<string> {
    return this.serialize(async () => {
      await this.get(id);
      const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
      const trash = join(this.root, "trash");
      await mkdir(trash, { recursive: true });
      const target = join(trash, `${id}-${stamp}`);
      await rename(this.dir(id), target);
      return target;
    });
  }
}
