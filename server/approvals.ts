import { randomBytes } from "node:crypto";
import { isAbsolute, join } from "node:path";
import type { AgentPermissionRequest } from "@getpaseo/protocol/agent-types";
import { z } from "zod";
import { type BotStore, readJson } from "./store";

export const MAX_RULES_PER_BOT = 200;
const MAX_COMMAND_CHARS = 2_000;

export const approvalRuleSchema = z.object({
  id: z.string(),
  command: z.string().min(1).max(MAX_COMMAND_CHARS),
  cwd: z.string().min(1).max(4_096),
  createdAt: z.string(),
  uses: z.number().int().nonnegative(),
  lastUsedAt: z.string().nullable(),
  // The tool name and its whole input as the request carried them, so the same command with other flags (a sandbox
  // switch, an escalation) still asks.
  tool: z.string().max(200).default(""),
  input: z.string().max(8_000).default(""),
});
export type ApprovalRule = z.infer<typeof approvalRuleSchema>;

// Values that look like credentials. A rule is a saved string on disk and a line in Settings, so it must not hold one.
const SECRET_PATTERNS = [
  /\b(?:gh[pousr]_|github_pat_|xox[abposr]-|sk-[A-Za-z0-9]|AKIA)[A-Za-z0-9_-]{8,}/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/i,
  /\b[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY)[A-Z0-9_]*=\S+/i,
  /--(?:password|token|secret|api-key)[= ]\S+/i,
];

export type ShellRequest = { command: string; cwd: string; tool: string; input: string };

// Stable text for a request's input: keys sorted at every level, so equal inputs give equal text.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}

export function shellCommand(request: Pick<AgentPermissionRequest, "detail" | "name" | "input">, agentCwd: string): ShellRequest | null {
  const detail = request.detail;
  if (!detail || detail.type !== "shell" || !detail.command) return null;
  return { command: detail.command, cwd: detail.cwd || agentCwd, tool: request.name ?? "", input: canonical(request.input ?? null) };
}

// A bot's remembered approvals (approvals.json): exact shell command plus exact folder. A longer command or another
// folder still asks, so a rule can never widen to a command the owner did not see.
export class ApprovalRules {
  constructor(private readonly bots: BotStore) {}

  private path(botId: string): string { return join(this.bots.dir(botId), "approvals.json"); }

  list(botId: string): Promise<ApprovalRule[]> { return readJson(this.path(botId), z.array(approvalRuleSchema), []); }

  private write(botId: string, rows: ApprovalRule[]): Promise<void> {
    return this.bots.writeAtomic(this.path(botId), `${JSON.stringify(z.array(approvalRuleSchema).parse(rows), null, 2)}\n`, 0o600);
  }

  async add(botId: string, command: string, cwd: string, now = new Date(), exact: { tool: string; input: string } = { tool: "", input: "" }): Promise<ApprovalRule> {
    if (!command.trim()) throw new Error("The command is empty, so there is nothing to remember.");
    if (command.length > MAX_COMMAND_CHARS) throw new Error(`Commands over ${MAX_COMMAND_CHARS} characters cannot be remembered.`);
    if (!isAbsolute(cwd)) throw new Error(`The folder must be an absolute path, got "${cwd}".`);
    if (SECRET_PATTERNS.some((pattern) => pattern.test(command))) throw new Error("This command looks like it carries a secret, so it is not remembered. Approve it each time instead.");
    return this.bots.serialize(async () => {
      const rows = await this.list(botId);
      const existing = rows.find((row) => row.command === command && row.cwd === cwd && row.tool === exact.tool && row.input === exact.input);
      if (existing) return existing;
      if (rows.length >= MAX_RULES_PER_BOT) throw new Error(`This bot already remembers ${MAX_RULES_PER_BOT} commands. Remove some in Settings first.`);
      const rule = { id: randomBytes(5).toString("hex"), command, cwd, createdAt: now.toISOString(), uses: 0, lastUsedAt: null, ...exact };
      await this.write(botId, [...rows, rule]);
      return rule;
    });
  }

  private static same(row: ApprovalRule, shell: Pick<ShellRequest, "command" | "cwd"> & Partial<Pick<ShellRequest, "tool" | "input">>): boolean {
    return row.command === shell.command && row.cwd === shell.cwd && row.tool === (shell.tool ?? "") && row.input === (shell.input ?? "");
  }

  async matches(botId: string, command: string, cwd: string, exact: { tool: string; input: string } = { tool: "", input: "" }): Promise<boolean> {
    return (await this.list(botId)).some((row) => ApprovalRules.same(row, { command, cwd, ...exact }));
  }

  used(botId: string, command: string, cwd: string, now = new Date(), exact: { tool: string; input: string } = { tool: "", input: "" }): Promise<void> {
    return this.bots.serialize(async () => {
      const rows = await this.list(botId);
      const row = rows.find((candidate) => ApprovalRules.same(candidate, { command, cwd, ...exact }));
      if (!row) return;
      row.uses += 1;
      row.lastUsedAt = now.toISOString();
      await this.write(botId, rows);
    });
  }

  remove(botId: string, id: string): Promise<void> {
    return this.bots.serialize(async () => this.write(botId, (await this.list(botId)).filter((row) => row.id !== id)));
  }
}

// Whether a chat was started by the owner: an app chat that is not an automation run. Automation runs (scheduled,
// Run now or webhook) carry an automation id and may hold text from a webhook body or a report; workers and
// delegated chats run on text a bot wrote. None of those may reach a pre-approved command.
export function ownerStarted(bound: { source: string }, metadata: unknown): boolean {
  if (bound.source !== "app") return false;
  const value = metadata && typeof metadata === "object" ? Reflect.get(metadata, "botwise") : null;
  return !(value && typeof value === "object" && ("automation" in value || "delegationId" in value || "deliver" in value));
}

// Whether a pending request is a remembered command for this bot. Only owner-started chats use rules, and only a
// plain tool request whose shell command and folder equal a saved rule exactly.
export async function rememberedApproval(rules: ApprovalRules, bound: { botId: string; source: string }, request: Pick<AgentPermissionRequest, "detail" | "kind" | "name" | "input">, agentCwd: string, metadata: unknown): Promise<boolean> {
  if (!ownerStarted(bound, metadata) || request.kind !== "tool") return false;
  const shell = shellCommand(request, agentCwd);
  if (!shell) return false;
  const exact = { tool: shell.tool, input: shell.input };
  if (!(await rules.matches(bound.botId, shell.command, shell.cwd, exact))) return false;
  await rules.used(bound.botId, shell.command, shell.cwd, new Date(), exact);
  return true;
}
