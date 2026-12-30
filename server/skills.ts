import { sharedResources } from "./shared-resources";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { skillChangeSchema, skillIdSchema, type BotSkill, type SkillChange } from "../shared/workflows";
import { type BotStore, revisionOf } from "./store";

async function regularText(path: string): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 128_000) throw new Error("Skill must be a regular text file of at most 128 KB.");
    const buffer = Buffer.alloc(128_001);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead > 128_000) throw new Error("Skill is too large.");
    const text = buffer.subarray(0, bytesRead).toString("utf8");
    if (text.length > 32_000 || text.includes("\0")) throw new Error("Skill must be text of at most 32,000 characters.");
    return text;
  } finally { await file.close(); }
}

async function absent(path: string): Promise<boolean> {
  try { await lstat(path); return false; } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return true; throw error; }
}

export class SkillStore {
  constructor(private readonly bots: BotStore) {}

  private async directory(botId: string, id?: string): Promise<string> {
    await this.bots.get(botId);
    const botDirectory = this.bots.dir(botId);
    if (!(await lstat(botDirectory)).isDirectory()) throw new Error("Bot directory must not be a link.");
    const base = join(this.bots.dir(botId), "skills");
    const path = id ? join(base, skillIdSchema.parse(id)) : base;
    for (const folder of id ? [base, path] : [base]) {
      if (!(await absent(folder)) && !(await lstat(folder)).isDirectory()) throw new Error("Skill directory must not be a link.");
    }
    return path;
  }

  async list(botId: string): Promise<BotSkill[]> {
    const base = await this.directory(botId);
    if (await absent(base)) return [];
    const names = await readdir(base, { withFileTypes: true });
    const list: BotSkill[] = [];
    for (const entry of names) {
      if (!entry.isDirectory() || !skillIdSchema.safeParse(entry.name).success) continue;
      const folder = await this.directory(botId, entry.name);
      const path = join(folder, "SKILL.md");
      if (await absent(path)) continue;
      const text = await regularText(path);
      const enabled = await absent(join(folder, ".disabled"));
      const previousPath = join(folder, ".previous.md");
      const previous = await absent(previousPath) ? null : await regularText(previousPath);
      list.push({ id: entry.name, text, revision: revisionOf(JSON.stringify({ text, enabled, previous })), enabled, canRestore: previous !== null });
    }
    return list.sort((a, b) => a.id.localeCompare(b.id));
  }

  async available(botId: string, includeShared: boolean): Promise<BotSkill[]> {
    const local = await this.list(botId);
    const enabled = local.filter(row => row.enabled);
    if (!includeShared) return enabled;
    for (const row of await sharedResources(this.bots)) {
      if (row.kind !== "skill" || !row.grants.includes(botId) || local.some(skill => skill.id === row.name)) continue;
      enabled.push({ id: row.name, text: row.text, revision: row.id, enabled: true, canRestore: false });
    }
    return enabled;
  }

  async restoreText(botId: string, id: string): Promise<string> {
    return regularText(join(await this.directory(botId, id), ".previous.md"));
  }

  async change(botId: string, raw: SkillChange): Promise<BotSkill[]> {
    const change = skillChangeSchema.parse(raw);
    await this.bots.serialize(async () => {
      const current = (await this.list(botId)).find((skill) => skill.id === change.id);
      if ((current?.revision ?? "") !== change.revision) throw new Error("Skill changed since the preview. Reload and review again.");
      if (!current && change.action !== "save") throw new Error("Skill no longer exists.");
      const folder = await this.directory(botId, change.id);
      const path = join(folder, "SKILL.md");
      if (change.action === "delete") {
        const trash = join(this.bots.dir(botId), "skill-trash");
        if (!(await absent(trash)) && !(await lstat(trash)).isDirectory()) throw new Error("Skill trash must not be a link.");
        await mkdir(trash, { recursive: true });
        await rename(folder, join(trash, `${change.id}-${Date.now()}`));
      } else if (change.action === "toggle") {
        if (change.enabled) {
          const disabled = join(folder, ".disabled");
          if (!(await absent(disabled))) await rename(disabled, join(folder, ".enabled"));
        } else await this.bots.writeAtomic(join(folder, ".disabled"), "Disabled by owner\n");
      } else {
        const text = change.action === "restore" ? await regularText(join(folder, ".previous.md")) : change.text;
        await mkdir(folder, { recursive: true });
        if (current) await this.bots.writeAtomic(join(folder, ".previous.md"), current.text);
        await this.bots.writeAtomic(path, text);
      }
    });
    return this.list(botId);
  }
}

export async function previewSkill(source: string): Promise<{ text: string; source: string }> {
  if (isAbsolute(source)) {
    const path = source.endsWith("/SKILL.md") ? source : join(source, "SKILL.md");
    if (!(await lstat(dirname(path))).isDirectory()) throw new Error("Skill import folder must not be a link.");
    return { text: await regularText(path), source: "Local SKILL.md (text only)" };
  }
  const url = new URL(source);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) throw new Error("Use a local Skill folder or an HTTPS GitHub SKILL.md URL.");
  let raw: URL;
  if (url.hostname === "github.com") {
    const [owner, repo, action, revision, ...path] = url.pathname.split("/").filter(Boolean);
    if (action !== "blob" || !owner || !repo || !revision || path.at(-1) !== "SKILL.md" || ![owner, repo, revision, ...path].every((part) => /^[A-Za-z0-9._-]+$/.test(part) && part !== "." && part !== "..")) throw new Error("Use a GitHub blob URL ending in SKILL.md. For skills.sh, open its GitHub source first.");
    raw = new URL(`https://raw.githubusercontent.com/${owner}/${repo}/${revision}/${path.join("/")}`);
  } else if (url.hostname === "raw.githubusercontent.com" && url.pathname.endsWith("/SKILL.md")) raw = url;
  else throw new Error("Only GitHub SKILL.md sources are supported. Open a skills.sh entry's GitHub source first.");
  const response = await fetch(raw, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!response.ok || !response.body) throw new Error(`Skill download returned HTTP ${response.status}.`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 128_000) throw new Error("Skill download exceeds 128 KB.");
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim() || text.length > 32_000 || text.includes("\0")) throw new Error("Skill must be nonempty text of at most 32,000 characters.");
  return { text, source: `${raw.href} (text only; scripts and assets are not imported)` };
}
