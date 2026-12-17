import { appendFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { BotStore } from "./store";

export const PROMPT_MEMORY_LINES = 200;
export const PROMPT_MEMORY_CHARS = 24_000;
const MAX_TOPIC_CHARS = 32_000;
const MAX_LOG_LINE_CHARS = 400;
const MAX_HITS = 20;
const TOPIC_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

// The part of MEMORY.md that goes into a chat's instructions: the first PROMPT_MEMORY_LINES lines or
// PROMPT_MEMORY_CHARS characters, whichever is smaller, cut at a line end, with a note saying how much was left out.
export function memoryForPrompt(text: string): string {
  const lines = text.split("\n");
  const kept: string[] = [];
  let size = 0;
  for (const line of lines) {
    if (kept.length >= PROMPT_MEMORY_LINES || size + line.length + 1 > PROMPT_MEMORY_CHARS) {
      // A single line longer than the whole budget is cut, so the top of memory is never empty.
      if (!kept.length) kept.push(`${line.slice(0, PROMPT_MEMORY_CHARS - 1)}…`);
      break;
    }
    kept.push(line);
    size += line.length + 1;
  }
  const cut = lines.length - kept.length;
  return cut > 0 ? `${kept.join("\n")}\n\n(${cut} more lines of MEMORY.md are not shown here. Keep the most useful facts near the top; move detail into topic files.)` : text;
}

function topicName(name: string): string {
  if (!TOPIC_NAME.test(name)) throw new Error(`Topic names use lowercase letters, digits and hyphens, at most 64 characters; got "${name}".`);
  return name;
}

const day = (at: Date): string => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
const clock = (at: Date): string => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;

// Topic files (memory/topics/<name>.md) hold detail the bot reads when it needs it; the daily log
// (memory/log/YYYY-MM-DD.md) keeps one line per finished owner chat turn, for search.
export class MemoryFiles {
  constructor(private readonly bots: BotStore) {}

  private dir(botId: string, kind: "topics" | "log"): string { return join(this.bots.dir(botId), "memory", kind); }

  async topics(botId: string): Promise<Array<{ name: string; chars: number }>> {
    const names = await readdir(this.dir(botId, "topics")).catch(() => [] as string[]);
    const rows = [];
    for (const file of names.filter((entry) => entry.endsWith(".md")).sort()) {
      rows.push({ name: file.slice(0, -3), chars: (await stat(join(this.dir(botId, "topics"), file))).size });
    }
    return rows;
  }

  async readTopic(botId: string, name: string): Promise<string> {
    const path = join(this.dir(botId, "topics"), `${topicName(name)}.md`);
    return readFile(path, "utf8").catch(() => { throw new Error(`No topic "${name}". List topics to see what exists.`); });
  }

  async saveTopic(botId: string, name: string, text: string): Promise<void> {
    const safe = topicName(name);
    if (text.length > MAX_TOPIC_CHARS) throw new Error(`A topic holds at most ${MAX_TOPIC_CHARS} characters; this is ${text.length}.`);
    await mkdir(this.dir(botId, "topics"), { recursive: true });
    await this.bots.serialize(() => this.bots.writeAtomic(join(this.dir(botId, "topics"), `${safe}.md`), text.endsWith("\n") ? text : `${text}\n`));
  }

  async logTurn(botId: string, entry: { at: Date; chat: string; text: string }): Promise<void> {
    const text = entry.text.replace(/\s+/g, " ").trim().slice(0, MAX_LOG_LINE_CHARS);
    if (!text) return;
    await mkdir(this.dir(botId, "log"), { recursive: true });
    await appendFile(join(this.dir(botId, "log"), `${day(entry.at)}.md`), `- ${clock(entry.at)} ${entry.chat.replace(/\s+/g, " ").slice(0, 80)}: ${text}\n`, { encoding: "utf8", mode: 0o600 });
  }

  // Log lines containing every word of the query, newest day first.
  async search(botId: string, query: string): Promise<Array<{ day: string; line: string }>> {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const days = (await readdir(this.dir(botId, "log")).catch(() => [] as string[])).filter((file) => /^\d{4}-\d{2}-\d{2}\.md$/.test(file)).sort().reverse();
    const hits: Array<{ day: string; line: string }> = [];
    for (const file of days) {
      const lines = (await readFile(join(this.dir(botId, "log"), file), "utf8")).split("\n").filter(Boolean).reverse();
      for (const line of lines) {
        if (words.every((word) => line.toLowerCase().includes(word))) hits.push({ day: file.slice(0, 10), line });
        if (hits.length >= MAX_HITS) return hits;
      }
    }
    return hits;
  }
}
