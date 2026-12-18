import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutomationStore } from "./automations";
import type { Connectors } from "./connectors/manager";
import type { Ask } from "./connectors/vault";
import { ItemStore } from "./items";
import { ProposalStore } from "./proposals";
import { offerApprovalsTool, requestWorkspaceTool, statusTool } from "./slack-tools";
import { BotStore } from "./store";

const ASK = "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const THREAD = "slack:T1:C1:111.1";
let root: string;
let stores: { bots: BotStore; items: ItemStore; automations: AutomationStore };
let botId: string;
let asks: Record<string, Ask>;

const dmOwner = vi.fn(async (_text: string, _buttons?: unknown) => ({ channel: "D1", ts: "1.1" }));
const connectors = { dmOwner: (text: string, buttons?: unknown) => dmOwner(text, buttons), askFor: async (thread: string, askId: string, agentId: string) => {
  const ask = asks[askId];
  if (!ask || ask.thread !== thread || ask.agentId !== agentId) throw new Error("That ask id is not one of this chat's messages.");
  return ask;
} } as unknown as Connectors;
const seed = (fields: Partial<Ask> = {}) => { asks[ASK] = { thread: THREAD, agentId: "chat-1", senderId: "U1", fromOwner: true, delivery: "public", at: new Date().toISOString(), ...fields }; };
const chat = (bot: string, fields: Record<string, unknown> = {}) => ({ id: "chat-1", workspaceId: null, metadata: { botwise: { botId: bot, source: "connector", thread: THREAD } }, archivedAt: null, pendingPermissions: [], title: "Slack chat", ...fields });
const page = <T>(entries: T[]) => ({ entries, pageInfo: { hasMore: false, nextCursor: null } });
const paseoWith = (agents: unknown[] = [], workspaces: unknown[] = []) => ({
  projects: { list: async () => ({ projects: [{ projectId: "p1", projectDisplayName: "web-app", projectRootPath: "/Users/me/web-app" }] }) },
  agents: { list: async () => page(agents.map((agent) => ({ agent }))) },
  workspaces: { list: async () => page(workspaces) },
});
const run = (args: unknown, paseo: unknown) => statusTool(stores, connectors).execute(args as never, { agent: chat(botId), paseo, signal: new AbortController().signal } as never) as Promise<{ text?: string; isError?: boolean }>;
const workspace = (id: string, fields: Record<string, unknown> = {}) => ({ id, name: id, title: id, projectDisplayName: "web-app", status: "running", branch: "fix-login", archivingAt: null, metadata: null, ...fields });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "bots-slack-tools-"));
  const bots = new BotStore(root);
  stores = { bots, items: new ItemStore(bots), automations: new AutomationStore(bots) };
  botId = (await bots.save({ name: "Scout", purpose: "Triage bugs", provider: "codex", model: "gpt-6-luna", modeId: null, cwd: "/tmp", enabled: true })).id;
  asks = {};
  dmOwner.mockClear();
  dmOwner.mockImplementation(async () => ({ channel: "D1", ts: "1.1" }));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("bot_paseo_status", () => {
  it("names projects in public and adds their folders only in a private answer", async () => {
    seed();
    const open = await run({ ask: ASK, what: "projects" }, paseoWith());
    expect(open.text).toContain("web-app");
    expect(open.text).not.toContain("/Users/me");
    seed({ delivery: "dm" });
    expect((await run({ ask: ASK, what: "projects" }, paseoWith())).text).toContain("/Users/me/web-app");
  });

  it("lists only this bot's open workspaces, found by tag or by a member chat", async () => {
    seed();
    const other = chat("other-bot", { id: "x", workspaceId: "w-other" });
    const member = chat(botId, { id: "m", workspaceId: "w-member" });
    const listed = await run({ ask: ASK, what: "workspaces" }, paseoWith([other, member], [
      workspace("w-tagged", { metadata: { botwise: { botId } } }),
      workspace("w-member"),
      workspace("w-other"),
      workspace("w-archiving", { metadata: { botwise: { botId } }, archivingAt: "2026-12-19T00:00:00Z" }),
    ]));
    expect(listed.text).toContain("w-tagged");
    expect(listed.text).toContain("w-member");
    expect(listed.text).not.toContain("w-other");
    expect(listed.text).not.toContain("w-archiving");
    expect(listed.text).not.toContain("fix-login");
  });

  it("counts what needs the owner in public and names it only in private", async () => {
    const logo = await stores.items.add(botId, { title: "Pick a logo", chatId: null });
    await stores.items.set(botId, logo.number, { asks: [{ text: "Which logo?", options: [], recommended: null }] }, "bot");
    const asking = chat(botId, { id: "c2", title: "Deploy chat", pendingPermissions: [{ id: "r1", name: "Bash", title: "Run deploy.sh" }] });
    seed();
    const open = await run({ ask: ASK, what: "needs-you" }, paseoWith([asking]));
    expect(open.text).toContain("1 item needs your owner; 1 permission request waiting in 1 chat.");
    expect(open.text).not.toContain("Pick a logo");
    expect(open.text).not.toContain("deploy.sh");
    seed({ delivery: "dm" });
    const closed = await run({ ask: ASK, what: "needs-you" }, paseoWith([asking]));
    expect(closed.text).toContain("Pick a logo");
    expect(closed.text).toContain("Run deploy.sh");
  });

  it("refuses an ask that is not this chat's", async () => {
    seed({ agentId: "someone-else" });
    const refused = await run({ ask: ASK, what: "projects" }, paseoWith());
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("not one of this chat's messages");
  });
});

const request = (args: Record<string, unknown>, paseo: unknown = paseoWith()) => requestWorkspaceTool(stores, connectors).execute({ ask: ASK, project: "web-app", isolation: "worktree", branch: "fix-login", title: "Fix login", prompt: "Fix the Safari redirect.", ...args } as never, { agent: chat(botId), paseo, signal: new AbortController().signal } as never) as Promise<{ text?: string; isError?: boolean }>;

describe("bot_request_workspace", () => {
  it("creates one pending request and sends the owner the whole prompt with Approve and Deny", async () => {
    seed();
    const prompt = `${"Fix the Safari redirect. ".repeat(90)}END-OF-PROMPT`;
    const done = await request({ prompt, base: "main" });
    expect(done.isError).toBeFalsy();
    expect(done.text).toContain("Asked the owner to approve a workspace in web-app");
    const [row] = await new ProposalStore(stores.bots).list(botId);
    expect(row).toMatchObject({ state: "pending", change: { kind: "workspace", projectId: "p1", projectName: "web-app", isolation: "worktree", branch: "fix-login", base: "main", prompt, thread: THREAD, requestedBy: "U1" } });
    const [text, buttons] = dmOwner.mock.calls[0]!;
    expect(text).toContain("END-OF-PROMPT");
    expect(buttons).toEqual([expect.objectContaining({ label: "Approve", value: `ws:approve:${botId}:${row!.id}` }), expect.objectContaining({ label: "Deny", value: `ws:deny:${botId}:${row!.id}` })]);
  });

  it("refuses a request whose ask is not the owner's, and creates nothing", async () => {
    seed({ fromOwner: false });
    const refused = await request({});
    expect(refused.text).toContain("Only the owner can request workspaces from Slack.");
    expect(await new ProposalStore(stores.bots).list(botId)).toEqual([]);
    expect(dmOwner).not.toHaveBeenCalled();
  });

  it("refuses a prompt over 2,500 characters, an unknown project and unusable branch names", async () => {
    seed();
    expect((await request({ prompt: "x".repeat(2_501) })).text).toContain("shorten it to 2500 characters");
    expect((await request({ project: "web" })).text).toContain("Close matches: web-app");
    expect((await request({ branch: "../main" })).text).toContain("not a usable branch name");
    expect((await request({ branch: undefined })).text).toContain("A worktree needs a branch name");
    expect((await request({ base: "a b" })).text).toContain("not a usable branch name");
    expect(await new ProposalStore(stores.bots).list(botId)).toEqual([]);
  });

  it("takes a project by id or by exact name, and ignores the branch for the project's own folder", async () => {
    seed();
    await request({ project: "p1", isolation: "directory", branch: "ignored" });
    expect((await new ProposalStore(stores.bots).list(botId))[0]!.change).toMatchObject({ isolation: "directory", branch: null, base: null });
  });

  it("allows 3 waiting requests per bot", async () => {
    seed();
    for (let index = 0; index < 3; index++) expect((await request({ branch: `b${index}` })).isError).toBeFalsy();
    expect((await request({ branch: "b4" })).text).toContain("3 workspace requests are already waiting");
  });

  it("keeps the request in Paseo when the direct message fails, and says so", async () => {
    seed();
    dmOwner.mockImplementation(async () => { throw new Error("missing im:write"); });
    expect((await request({})).text).toContain("Posted to Paseo only: missing im:write");
    expect((await new ProposalStore(stores.bots).list(botId))[0]!.state).toBe("pending");
  });
});

describe("bot_offer_approvals", () => {
  const offer = (paseo: unknown) => offerApprovalsTool(connectors).execute({ ask: ASK } as never, { agent: chat(botId), paseo, signal: new AbortController().signal } as never) as Promise<{ text?: string; isError?: boolean }>;
  const shell = { id: "r1", kind: "tool", name: "Bash", detail: { type: "shell", command: "npm test" } };
  const plan = { id: "r2", kind: "plan", name: "Plan" };

  it("sends the owner one direct message per request it can show in full, with Allow and Deny", async () => {
    seed();
    const asking = chat(botId, { id: "c2", title: "Deploy chat", pendingPermissions: [shell, plan] });
    const foreign = chat("other-bot", { id: "c3", pendingPermissions: [{ ...shell, id: "r9" }] });
    const done = await offer(paseoWith([asking, foreign]));
    expect(dmOwner).toHaveBeenCalledTimes(1);
    const [text, buttons] = dmOwner.mock.calls[0]!;
    expect(text).toContain("npm test");
    expect(buttons).toEqual([expect.objectContaining({ value: "perm:allow:c2:r1" }), expect.objectContaining({ value: "perm:deny:c2:r1" })]);
    expect(done.text).toContain("Sent the owner 1 request");
    expect(done.text).toContain("1 more must be answered in Paseo");
  });

  it("refuses an ask that is not the owner's", async () => {
    seed({ fromOwner: false });
    expect((await offer(paseoWith([chat(botId, { pendingPermissions: [shell] })]))).text).toContain("Only the owner can answer permission requests.");
    expect(dmOwner).not.toHaveBeenCalled();
  });
});
