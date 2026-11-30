import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Bot, type BotFile, type BotInput, botIdSchema, botInputSchema, botSchema, type FileKind, historyIdSchema, MAX_FILE_CHARS, MAX_HISTORY_VERSIONS, MAX_NOTE_CHARS } from "../shared/bots";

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

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT";
}

// The plugin process is the only writer, so one in-process queue keeps read-modify-write
// operations (memory appends, revision-checked saves) from interleaving.
export class BotStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly root: string) {}

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation, operation);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private dir(id: string): string {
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

  private async writeAtomic(path: string, text: string): Promise<void> {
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
      if (fields.id) {
        const existing = await this.get(fields.id);
        const { soul: _soul, ...botFields } = fields;
        const bot = botSchema.parse({ ...existing, ...botFields, id: existing.id, createdAt: existing.createdAt, updatedAt: stamp });
        await this.writeAtomic(join(this.dir(bot.id), "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
        return bot;
      }
      const { soul, ...botFields } = fields;
      const bot = botSchema.parse({ ...botFields, id: newBotId(fields.name), createdAt: stamp, updatedAt: stamp });
      const dir = this.dir(bot.id);
      await mkdir(dir, { recursive: true });
      await this.writeAtomic(join(dir, FILE_NAMES.soul), soul?.trim() ? `${soul.trim()}\n` : defaultSoul(bot.name, bot.purpose));
      await this.writeAtomic(join(dir, FILE_NAMES.memory), "");
      await this.writeAtomic(join(dir, "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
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

  saveFile(id: string, kind: FileKind, text: string, revision: string, now = new Date()): Promise<string> {
    return this.serialize(async () => {
      const bot = await this.get(id);
      const problem = fileLimitProblem(bot.name, kind, text);
      if (problem) throw new Error(problem);
      const current = await this.readFile(id, kind);
      if (current.revision !== revision) throw new StaleRevisionError();
      await this.writeWithHistory(id, kind, current.text, text, now);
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
      return line;
    });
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
