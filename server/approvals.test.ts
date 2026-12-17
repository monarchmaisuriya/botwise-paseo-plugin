import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApprovalRules, MAX_RULES_PER_BOT, rememberedApproval, shellCommand } from "./approvals";
import { BotStore } from "./store";

let root: string;
let bots: BotStore;
let rules: ApprovalRules;
let botId: string;
let other: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "botwise-approvals-"));
  bots = new BotStore(root);
  rules = new ApprovalRules(bots);
  const base = { purpose: "x", provider: "claude", model: "m", modeId: null, cwd: "/repo", enabled: true };
  botId = (await bots.save({ ...base, name: "Scout" })).id;
  other = (await bots.save({ ...base, name: "Other" })).id;
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("remembered approvals", () => {
  it("allows only the exact command in the exact folder for that bot", async () => {
    await rules.add(botId, "npm test", "/repo");
    expect(await rules.matches(botId, "npm test", "/repo")).toBe(true);
    expect(await rules.matches(botId, "npm test -- --watch", "/repo")).toBe(false);
    expect(await rules.matches(botId, "npm test ", "/repo")).toBe(false);
    expect(await rules.matches(botId, "npm test", "/repo2")).toBe(false);
    expect(await rules.matches(botId, "npm test", "/repo/sub")).toBe(false);
    expect(await rules.matches(other, "npm test", "/repo")).toBe(false);
  });

  it("refuses commands that carry secrets, relative folders and empty commands", async () => {
    await expect(rules.add(botId, "curl -H 'Authorization: Bearer abc123def456ghi789'", "/repo")).rejects.toThrow("secret");
    await expect(rules.add(botId, "GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789 gh pr list", "/repo")).rejects.toThrow("secret");
    await expect(rules.add(botId, "npm test", "repo")).rejects.toThrow("absolute");
    await expect(rules.add(botId, "   ", "/repo")).rejects.toThrow("empty");
  });

  it("keeps one rule per command and folder, counts uses and removes", async () => {
    await rules.add(botId, "npm test", "/repo");
    await rules.add(botId, "npm test", "/repo");
    expect(await rules.list(botId)).toHaveLength(1);
    await rules.used(botId, "npm test", "/repo");
    expect((await rules.list(botId))[0].uses).toBe(1);
    await rules.remove(botId, (await rules.list(botId))[0].id);
    expect(await rules.list(botId)).toHaveLength(0);
  });

  it(`caps rules at ${MAX_RULES_PER_BOT} per bot`, async () => {
    for (let i = 0; i < MAX_RULES_PER_BOT; i++) await rules.add(botId, `echo ${i}`, "/repo");
    await expect(rules.add(botId, "echo extra", "/repo")).rejects.toThrow(String(MAX_RULES_PER_BOT));
  });

  it("reads the shell command and folder from a request, falling back to the agent folder", () => {
    expect(shellCommand({ name: "Bash", input: { b: 1, a: [2, { d: 3, c: 4 }] }, detail: { type: "shell", command: "ls", cwd: "/a" } } as never, "/b")).toEqual({ command: "ls", cwd: "/a", tool: "Bash", input: '{"a":[2,{"c":4,"d":3}],"b":1}' });
    expect(shellCommand({ detail: { type: "shell", command: "ls" } } as never, "/b")).toEqual({ command: "ls", cwd: "/b", tool: "", input: "null" });
    expect(shellCommand({ detail: { type: "edit", filePath: "/a" } } as never, "/b")).toBeNull();
    expect(shellCommand({ kind: "tool" } as never, "/b")).toBeNull();
  });
});

describe("remembered approval decision", () => {
  const request = (command: string, cwd?: string) => ({ id: "r1", kind: "tool", name: "Bash", detail: { type: "shell", command, ...(cwd ? { cwd } : {}) } }) as never;
  const meta = (fields: Record<string, unknown> = {}) => ({ botwise: { botId: "x", ...fields } });
  const remember = async (command: string, cwd = "/repo") => { const shell = shellCommand(request(command), cwd)!; await rules.add(botId, shell.command, shell.cwd, new Date(), { tool: shell.tool, input: shell.input }); };
  it("approves an owner chat's exact remembered command and counts the use", async () => {
    await remember("npm test");
    expect(await rememberedApproval(rules, { botId, source: "app" }, request("npm test"), "/repo", meta())).toBe(true);
    expect((await rules.list(botId))[0].uses).toBe(1);
  });
  it("never approves for chats the owner did not start", async () => {
    await remember("npm test");
    for (const [source, fields] of [["env", {}], ["look", {}], ["worker", {}], ["app", { automation: "a1", automationRunAt: "t" }], ["app", { delegationId: "d1" }], ["app", { deliver: "home" }]] as const) {
      expect(await rememberedApproval(rules, { botId, source }, request("npm test"), "/repo", meta(fields))).toBe(false);
    }
    expect((await rules.list(botId))[0].uses).toBe(0);
  });
  it("asks again when the same command comes with other tool input, such as a sandbox switch", async () => {
    const plain = { id: "r1", kind: "tool", name: "Bash", input: { command: "npm test" }, detail: { type: "shell", command: "npm test" } } as never;
    const unsandboxed = { id: "r1", kind: "tool", name: "Bash", input: { command: "npm test", dangerouslyDisableSandbox: true }, detail: { type: "shell", command: "npm test" } } as never;
    const shell = shellCommand(plain, "/repo")!;
    await rules.add(botId, shell.command, shell.cwd, new Date(), { tool: shell.tool, input: shell.input });
    expect(await rememberedApproval(rules, { botId, source: "app" }, plain, "/repo", meta())).toBe(true);
    expect(await rememberedApproval(rules, { botId, source: "app" }, unsandboxed, "/repo", meta())).toBe(false);
    const reordered = { id: "r1", kind: "tool", name: "Bash", input: { description: "x", command: "npm test" }, detail: { type: "shell", command: "npm test" } } as never;
    expect(await rememberedApproval(rules, { botId, source: "app" }, reordered, "/repo", meta())).toBe(false);
  });

  it("asks for anything that is not the exact command or not a plain tool request", async () => {
    await remember("npm test");
    expect(await rememberedApproval(rules, { botId, source: "app" }, request("npm test; rm -rf /"), "/repo", meta())).toBe(false);
    expect(await rememberedApproval(rules, { botId, source: "app" }, { id: "r", kind: "tool", detail: { type: "edit", filePath: "/repo/a" } } as never, "/repo", meta())).toBe(false);
    expect(await rememberedApproval(rules, { botId, source: "app" }, { id: "r", kind: "mode", detail: { type: "shell", command: "npm test" } } as never, "/repo", meta())).toBe(false);
  });
});
