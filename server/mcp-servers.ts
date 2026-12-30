import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { McpServerConfig } from "@getpaseo/protocol/agent-types";
import { z } from "zod";
import { ownerStarted } from "./approvals";
import { type BotStore, readJson } from "./store";

// Names Paseo and Botwise already use for their own servers.
export const RESERVED_MCP_NAMES = ["paseo", "botwise"] as const;
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const MAX_SERVERS = 30;

import { mcpConfigSchema, type McpConfig } from "./mcp-config";
import { sharedResources, libraryChat } from "./shared-resources";
export { mcpConfigSchema, type McpConfig } from "./mcp-config";

const entrySchema = z.object({ name: z.string().regex(NAME), enabled: z.boolean(), config: mcpConfigSchema, addedAt: z.string() });
type Entry = z.infer<typeof entrySchema>;

// What Settings may show: never header or env values, which often hold tokens.
export type McpServerView = { name: string; enabled: boolean; type: McpConfig["type"]; target: string; secretKeys: string[]; addedAt: string };

// Where a server is, with anything that may be a credential replaced: URL user and password, query values, and
// arguments that follow --*key, --*token, --*secret or --*password, or that are written as --*key=value.
export function safeTarget(config: McpConfig): string {
  if (config.type !== "stdio") {
    try {
      const url = new URL(config.url);
      if (url.username || url.password) { url.username = "…"; url.password = ""; }
      for (const key of [...url.searchParams.keys()]) url.searchParams.set(key, "…");
      return url.toString();
    } catch { return "(address hidden)"; }
  }
  const secretFlag = /^--?[A-Za-z0-9_-]*(?:key|token|secret|password|passwd|auth)[A-Za-z0-9_-]*$/i;
  const parts = [config.command];
  const args = config.args ?? [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const eq = arg.indexOf("=");
    if (eq > 0 && secretFlag.test(arg.slice(0, eq))) parts.push(`${arg.slice(0, eq)}=…`);
    else if (secretFlag.test(arg) && i + 1 < args.length) { parts.push(arg, "…"); i++; }
    else parts.push(/^(?:gh[pousr]_|github_pat_|xox[abposr]-|sk-)[A-Za-z0-9_-]{8,}/.test(arg) ? "…" : arg);
  }
  return parts.join(" ");
}

function view(entry: Entry): McpServerView {
  const config = entry.config;
  const target = safeTarget(config);
  const secretKeys = Object.keys((config.type === "stdio" ? config.env : config.headers) ?? {});
  return { name: entry.name, enabled: entry.enabled, type: config.type, target, secretKeys, addedAt: entry.addedAt };
}

// A bot's MCP servers (mcp.json in its folder, mode 0600, since configs carry tokens).
export class BotMcpServers {
  constructor(private readonly bots: BotStore) {}

  private path(botId: string): string { return join(this.bots.dir(botId), "mcp.json"); }
  private entries(botId: string): Promise<Entry[]> { return readJson(this.path(botId), z.array(entrySchema), []); }
  private write(botId: string, rows: Entry[]): Promise<void> {
    return this.bots.writeAtomic(this.path(botId), `${JSON.stringify(rows.sort((a, b) => a.name.localeCompare(b.name)), null, 2)}\n`, 0o600);
  }

  async list(botId: string): Promise<McpServerView[]> { return (await this.entries(botId)).map(view); }

  async snapshot(botId: string, name: string) {
    return (await this.entries(botId)).find(row => row.name === name);
  }

  async enabledConfigs(botId: string, agentId?: string, metadata?: unknown): Promise<Record<string, McpConfig>> {
    const local = await this.entries(botId);
    const names = new Set(local.map(row => row.name.toLowerCase()));
    const enabled = local.filter(row => row.enabled);
    const shared = await libraryChat(this.bots,botId,agentId,metadata) ? (await sharedResources(this.bots)).filter(row => row.grants.includes(botId) && !names.has(row.name.toLowerCase())) : [];
    return Object.fromEntries([...enabled.map(row => [row.name, row.config]), ...shared.flatMap(row => row.kind === "mcp" ? [[row.name, row.config]] : [])]);
  }

  async save(botId: string, name: string, config: McpConfig, now = new Date(), enabled = true): Promise<void> {
    if ((RESERVED_MCP_NAMES as readonly string[]).includes(name.toLowerCase())) throw new Error(`"${name}" is reserved for Paseo's own tools. Choose another name.`);
    if (!NAME.test(name)) throw new Error(`Server names use letters, digits, hyphens and underscores, at most 64 characters; got "${name}".`);
    const parsed = mcpConfigSchema.parse(config);
    await this.bots.serialize(async () => {
      const rows = await this.entries(botId);
      if (rows.length >= MAX_SERVERS) throw new Error(`A bot can have ${MAX_SERVERS} MCP servers.`);
      if (rows.some((row) => row.name.toLowerCase() === name.toLowerCase())) throw new Error(`This bot already has a server named "${rows.find((row) => row.name.toLowerCase() === name.toLowerCase())!.name}". Remove it first, or choose another name.`);
      await this.write(botId, [...rows, { name, enabled, config: parsed, addedAt: now.toISOString() }]);
    });
  }

  setEnabled(botId: string, name: string, enabled: boolean): Promise<void> {
    return this.bots.serialize(async () => {
      const rows = await this.entries(botId);
      const row = rows.find((candidate) => candidate.name === name);
      if (!row) throw new Error(`No MCP server named "${name}".`);
      row.enabled = enabled;
      await this.write(botId, rows);
    });
  }

  remove(botId: string, name: string): Promise<void> {
    return this.bots.serialize(async () => this.write(botId, (await this.entries(botId)).filter((row) => row.name !== name)));
  }
}

// The servers a session gets when it opens: chats the owner started, and workers those chats start. A chat from
// Slack, GitHub or Jira, an automation or webhook run, and a delegated chat run on text the owner did not write;
// look-around and tidy runs are read-only. None of them get tools that can reach other services.
export async function mcpServersFor(servers: BotMcpServers, botId: string, bound: { source: string }, metadata: unknown = {}, agentId?: string): Promise<Record<string, McpServerConfig>> {
  if (bound.source !== "worker" && !ownerStarted(bound, metadata)) return {};
  return servers.enabledConfigs(botId, ownerStarted(bound, metadata) ? agentId : undefined, metadata);
}

// Other apps' configs: Claude Code (~/.claude.json), Claude Desktop and Cursor (~/.cursor/mcp.json). Read only.
const SOURCES = [
  { source: "Claude Code", path: [".claude.json"] },
  { source: "Claude Desktop", path: ["Library", "Application Support", "Claude", "claude_desktop_config.json"] },
  { source: "Cursor", path: [".cursor", "mcp.json"] },
] as const;

function normalize(raw: unknown): McpConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const type = value.type === "http" || value.type === "sse" || value.type === "stdio" ? value.type : typeof value.command === "string" ? "stdio" : typeof value.url === "string" ? (/\/sse\/?$/.test(value.url) ? "sse" : "http") : null;
  if (!type) return null;
  const candidate = type === "stdio" ? { type, command: value.command, args: value.args, env: value.env } : { type, url: value.url, headers: value.headers };
  const parsed = mcpConfigSchema.safeParse(JSON.parse(JSON.stringify(candidate)));
  return parsed.success ? parsed.data : null;
}

export async function importable(home: string): Promise<Array<{ source: string; name: string; config: McpConfig }>> {
  const found: Array<{ source: string; name: string; config: McpConfig }> = [];
  for (const { source, path } of SOURCES) {
    let parsed: unknown;
    try { parsed = JSON.parse(await readFile(join(home, ...path), "utf8")); } catch { continue; }
    const servers = parsed && typeof parsed === "object" ? (parsed as { mcpServers?: unknown }).mcpServers : null;
    if (!servers || typeof servers !== "object") continue;
    for (const [name, raw] of Object.entries(servers as Record<string, unknown>)) {
      const config = normalize(raw);
      if (config && NAME.test(name) && !(RESERVED_MCP_NAMES as readonly string[]).includes(name.toLowerCase())) found.push({ source, name, config });
    }
  }
  return found;
}
