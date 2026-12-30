import { intelligence } from "./intelligence";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { defaultHandleFor } from "../shared/connectors";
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

// Include each line ending in its identity: cleanup must not normalize owner-authored bytes.
export function deduplicateMemory(text: string): string {
  const seen = new Set<string>();
  return (text.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) ?? []).filter((line) => {
    if (!line.startsWith("- ")) return true;
    if (seen.has(line)) return false;
    seen.add(line);
    return true;
  }).join("");
}

export function fileLimitProblem(name: string, kind: FileKind, text: string): string | null {
  if (text.length <= MAX_FILE_CHARS) return null;
  return `Bot ${name}: ${FILE_NAMES[kind]} is ${text.length.toLocaleString("en-US")} characters; the limit is ${MAX_FILE_CHARS.toLocaleString("en-US")}. Shorten it and try again.`;
}

function newBotId(slug: string): string {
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
  private readonly tidyTokens = new Map<string, object>();

  constructor(readonly root: string) {}

  recordResult(id: string, agentId: string, failed: boolean): Promise<void> {
    return this.serialize(async () => {
      const bot = await this.get(id);
      bot.unreadResult = { id: randomBytes(8).toString("hex"), agentId, failed };
      await this.writeAtomic(join(this.dir(id), "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
    });
  }

  acknowledgeResult(id: string, resultId: string, agentId: string): Promise<void> {
    return this.serialize(async () => {
      const bot = await this.get(id);
      if (bot.unreadResult?.id !== resultId || bot.unreadResult.agentId !== agentId) return;
      bot.unreadResult = null;
      await this.writeAtomic(join(this.dir(id), "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
    });
  }

  // Advance before changing the bot so a revoke-and-restore never reuses earlier evidence.
  private async invalidateEvidence(before: Bot, after: Bot) {
    const scope = (bot:Bot) => JSON.stringify([bot.enabled,bot.provider,bot.model,bot.memoryEnabled,bot.connectors.github,bot.connectors.jira]);
    if (scope(before)===scope(after)) return;
    const path=join(this.dir(before.id),"intelligence.json");
    const raw=await readJson(path,z.unknown(),null);
    if (!raw) return;
    const data=intelligence.parse(raw);
    data.scopeRevision++;
    data.revision++;
    data.briefs=[];
    if (!after.enabled || !after.memoryEnabled || before.provider!==after.provider || before.model!==after.model) {
      data.epoch++;
      data.candidates=[];
      data.conversations=[];
      data.semantic=false;
      data.sources.conversations=false;
    }
    await this.writeAtomic(path,JSON.stringify(data),0o600);
  }

  private invalidateTidy(before: Bot, after: Bot): void {
    if ((before.enabled && !after.enabled) || (before.memoryEnabled && !after.memoryEnabled) || (before.tidyUp.on && !after.tidyUp.on)) this.tidyTokens.set(before.id, {});
  }

  beginTidy(id: string): Promise<{ memory: BotFile; token: object } | null> {
    return this.serialize(async () => {
      const bot = await this.get(id);
      if (!bot.enabled || !bot.memoryEnabled || !bot.tidyUp.on) return null;
      const token = this.tidyTokens.get(id) ?? {};
      this.tidyTokens.set(id, token);
      return { memory: await this.readFile(id, "memory"), token };
    });
  }

  commitTidy(id: string, text: string, snapshot: { memory: BotFile; token: object }, now = new Date()): Promise<boolean> {
    return this.serialize(async () => {
      const bot = await this.get(id);
      if (!bot.enabled || !bot.memoryEnabled || !bot.tidyUp.on || this.tidyTokens.get(id) !== snapshot.token) return false;
      const current = await this.readFile(id, "memory");
      if (current.revision !== snapshot.memory.revision) return false;
      if (text !== deduplicateMemory(current.text)) throw new Error("Memory cleanup may only remove later byte-identical exact duplicate fact lines.");
      const problem = fileLimitProblem(bot.name, "memory", text);
      if (problem) throw new Error(problem);
      if (current.text !== text) {
        await this.writeWithHistory(id, "memory", current.text, text, now);
        try {
          await this.recordMemoryChange(id, current.text, text, { by: "tidy-up", source: null }, now);
        } catch (error) {
          throw new Error(`MEMORY.md was cleaned and its previous version was saved, but memory history could not be recorded. Use file version history to restore it. ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return true;
    });
  }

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

  async writeAtomic(path: string, text: string, mode?: number): Promise<void> {
    const temp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
    await writeFile(temp, text, mode === undefined ? "utf8" : { encoding: "utf8", mode });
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
      const raw = JSON.parse(text);
      // A file without workerMode gets the fast default; the owner is told again, even if an older version
      // stripped a "Same as chat" choice on its last write.
      if (raw && typeof raw === "object" && !("workerMode" in raw)) raw.workerModeNoticeAt = null;
      return botSchema.parse(raw);
    } catch (error) {
      throw new Error(`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  save(input: BotInput, now = new Date()): Promise<Bot> {
    return this.serialize(async () => {
      const fields = botInputSchema.parse(input);
      const stamp = now.toISOString();
      const { soul, templateId, cwd, expectedUpdatedAt, ...botFields } = fields;
      if (fields.id) {
        const existing = await this.get(fields.id);
        if (expectedUpdatedAt !== undefined && existing.updatedAt !== expectedUpdatedAt) throw new Error("Bot settings changed elsewhere. Your draft is kept. Reload this page and review the latest settings before saving.");
        const bot = botSchema.parse({ ...existing, ...botFields, cwd: cwd?.trim() || existing.cwd, id: existing.id, createdAt: existing.createdAt, updatedAt: stamp });
        await this.invalidateEvidence(existing,bot);
        this.invalidateTidy(existing, bot);
        await this.writeAtomic(join(this.dir(bot.id), "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
        return bot;
      }
      const slug = defaultHandleFor(fields.name);
      const id = newBotId(slug);
      const taken = new Set((await this.list()).map((bot) => bot.connectors.slack?.handle.toLowerCase()));
      let handle = slug;
      for (let index = 2; taken.has(handle); index++) {
        const suffix = `-${index}`;
        handle = slug.slice(0, 40 - suffix.length) + suffix;
      }
      const dir = this.dir(id);
      // Without a working folder the bot works in its own home folder.
      const home = join(dir, "home");
      const bot = botSchema.parse({ connectors: { slack: { on: true, ownerCommands: false, handle, channels: [] } }, lookAround: LOOK_AROUND_DEFAULTS, tidyUp: TIDY_UP_DEFAULTS, ...botFields, cwd: cwd?.trim() || home, id, templateId: templateId ?? null, firstRun: true, createdAt: stamp, updatedAt: stamp });
      await mkdir(home, { recursive: true });
      await this.writeAtomic(join(dir, FILE_NAMES.soul), soul?.trim() ? `${soul.trim()}\n` : defaultSoul(bot.name, bot.purpose));
      await this.writeAtomic(join(dir, FILE_NAMES.memory), "");
      await this.writeAtomic(join(dir, "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
      return bot;
    });
  }

  // One or more settings, applied to the bot as it is now (no lost update from a stale screen).
  patch(id: string, patch: BotPatch, now = new Date(), expectedUpdatedAt?: string): Promise<Bot> {
    return this.serialize(async () => {
      const existing = await this.get(id);
      if (expectedUpdatedAt !== undefined && existing.updatedAt !== expectedUpdatedAt) throw new Error("Bot settings changed. Reload before granting access.");
      const updatedAt = expectedUpdatedAt === undefined ? now.toISOString() : new Date(Math.max(now.getTime(), (Date.parse(existing.updatedAt) || 0) + 1)).toISOString();
      const bot = botSchema.parse({ ...existing, ...botPatchSchema.parse(patch), updatedAt });
      const slack = bot.connectors.slack;
      if (slack?.on && (!existing.connectors.slack?.on || slack.handle !== existing.connectors.slack.handle)) {
        if (!/^[a-z0-9][a-z0-9-]{0,39}$/i.test(slack.handle)) throw new Error("Start the Slack handle with a letter or digit. Use only letters, digits and hyphens.");
        if ((await this.list()).some((other) => other.id !== id && other.connectors.slack?.on && other.connectors.slack.handle.toLowerCase() === slack.handle.toLowerCase())) throw new Error("Another bot uses this Slack handle. Choose a different handle.");
      }
      await this.invalidateEvidence(existing,bot);
      this.invalidateTidy(existing, bot);
      await this.writeAtomic(join(this.dir(id), "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
      return bot;
    });
  }

  applyProfile(id: string, expected: string, soulRevision: string, change: { name?: string; purpose?: string; soul?: string }): Promise<Bot> {
    return this.serialize(async () => {
      const current = await this.get(id);
      if (current.updatedAt !== expected) throw new StaleRevisionError();
      const soul = await this.readFile(id, "soul");
      if (soul.revision !== soulRevision) throw new StaleRevisionError();
      if (change.soul !== undefined) {
        const problem = fileLimitProblem(current.name, "soul", change.soul);
        if (problem) throw new Error(problem);
        await this.writeWithHistory(id, "soul", soul.text, change.soul, new Date());
      }
      const bot = botSchema.parse({ ...current, ...(change.name !== undefined ? { name: change.name } : {}), ...(change.purpose !== undefined ? { purpose: change.purpose } : {}), updatedAt: new Date().toISOString() });
      await this.writeAtomic(join(this.dir(id), "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
      return bot;
    });
  }

  // Fields Botwise itself keeps on a bot (Home Chat, first run, when background jobs last ran), never set by
  // the owner's form.
  recoverHomeHandoff(id: string): Promise<void> {
    return this.serialize(async () => {
      const bot = await this.get(id);
      if (bot.homeCreation?.state !== "creating") return;
      bot.homeCreation.state = "unknown";
      await this.writeAtomic(join(this.dir(id), "bot.json"), `${JSON.stringify(botSchema.parse(bot), null, 2)}\n`);
    });
  }

  acknowledgeHomeHandoff(id: string, agentId: string, at: string, note: string): Promise<void> {
    return this.serialize(async () => {
      const reason = z.string().trim().min(1).max(2_000).parse(note);
      const bot = await this.get(id);
      if (!bot.homeCreation || bot.homeCreation.agentId !== agentId || bot.homeCreation.at !== at || bot.homeCreation.state !== "unknown") throw new Error("Home handoff changed. Inspect the current recorded chat before acknowledging.");
      bot.homeChatId = agentId;
      bot.homeCreationAcknowledgement = { agentId, at: new Date().toISOString(), note: reason };
      bot.homeCreation = null;
      await this.writeAtomic(join(this.dir(id), "bot.json"), `${JSON.stringify(botSchema.parse(bot), null, 2)}\n`);
    });
  }

  mark(id: string, patch: Partial<Pick<Bot, "homeChatId" | "homeCreation" | "weekWorkspaces" | "folderWeekWorkspaces" | "chatsWorkspaceId" | "firstRun" | "lastLookAt" | "lastTidyAt" | "lastChatAt" | "workerModeNoticeAt" | "lastFollowUpAt">>): Promise<Bot> {
    return this.serialize(async () => {
      const bot = botSchema.parse({ ...(await this.get(id)), ...patch });
      await this.writeAtomic(join(this.dir(id), "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
      return bot;
    });
  }

  // One automation's workspace entry, changed under the store lock so runs of different automations never drop each other's entry.
  setAutomationWorkspace(id: string, automationId: string, workspaceId: string): Promise<Bot> {
    return this.serialize(async () => {
      const current = await this.get(id);
      const bot = botSchema.parse({ ...current, automationWorkspaces: { ...current.automationWorkspaces, [automationId]: workspaceId } });
      await this.writeAtomic(join(this.dir(id), "bot.json"), `${JSON.stringify(bot, null, 2)}\n`);
      return bot;
    });
  }

  // Drops a deleted automation's workspace entry. Called from inside serialize (the automation store's change), so it
  // writes directly; the workspace itself keeps its tabs.
  async forgetAutomationWorkspaceLocked(id: string, automationId: string): Promise<void> {
    const current = await this.get(id);
    if (!current.automationWorkspaces || !(automationId in current.automationWorkspaces)) return;
    const { [automationId]: _gone, ...rest } = current.automationWorkspaces;
    await this.writeAtomic(join(this.dir(id), "bot.json"), `${JSON.stringify(botSchema.parse({ ...current, automationWorkspaces: rest }), null, 2)}\n`);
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
  appendMemory(id: string, note: string, now = new Date(), source?: string, automated = false): Promise<string> {
    return this.serialize(async () => {
      const line = note.trim().replace(/\s*\n\s*/g, " ");
      if (!line) throw new Error("The note is empty. Write one fact to remember.");
      if (line.length > MAX_NOTE_CHARS) throw new Error(`The note is ${line.length.toLocaleString("en-US")} characters; the limit is ${MAX_NOTE_CHARS.toLocaleString("en-US")}. Save one short fact.`);
      const bot = await this.get(id);
      if (automated && !bot.memoryEnabled) throw new Error("Bot-specific memory is off. Your owner can enable it in Settings.");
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

  // Takes every line stating `fact` out of MEMORY.md.
  forgetMemory(id: string, fact: string, author: MemoryAuthor, now = new Date(), automated = false): Promise<number> {
    return this.serialize(async () => {
      if (automated && !(await this.get(id)).memoryEnabled) throw new Error("Bot-specific memory is off. Your owner can enable it in Settings.");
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
    const difference = (lines: string[], other: string[]) => {
      const remaining = [...other];
      return lines.filter((line) => {
        const index = remaining.indexOf(line);
        if (index < 0) return true;
        remaining.splice(index, 1);
        return false;
      });
    };
    const row: MemoryHistoryRow = {
      id: randomBytes(6).toString("hex"),
      at: now.toISOString(),
      by: author.by,
      source: author.source,
      added: difference(afterLines, beforeLines),
      removed: difference(beforeLines, afterLines),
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
      this.tidyTokens.delete(id);
      return target;
    });
  }
}
