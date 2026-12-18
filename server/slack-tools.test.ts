import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AutomationStore } from "./automations";
import type { Connectors } from "./connectors/manager";
import type { Ask } from "./connectors/vault";
import { ItemStore } from "./items";
import { statusTool } from "./slack-tools";
import { BotStore } from "./store";

const ASK = "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const THREAD = "slack:T1:C1:111.1";
let root: string;
let stores: { bots: BotStore; items: ItemStore; automations: AutomationStore };
let botId: string;
let asks: Record<string, Ask>;

const connectors = { askFor: async (thread: string, askId: string, agentId: string) => {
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
