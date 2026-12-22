import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutomationStore } from "./automations";
import { ItemStore } from "./items";
import { BotStore } from "./store";
import { ProposalStore } from "./proposals";
import { automationTools, instructionsTool, isOwnBookkeeping, itemTools, memoryTools, suggestTool, toolIdentity, workerTool } from "./tools";
import { withWorkspaces } from "./test-host";

const input = { name: "Scout", purpose: "Triage bugs", provider: "codex", model: "gpt-6-luna", modeId: null, cwd: "/tmp", enabled: true };
let root: string;
let stores: { bots: BotStore; items: ItemStore; automations: AutomationStore };
let botId: string;
const agent = (bot: string, fields: Record<string, unknown> = {}) => ({ id: "chat-1", workspaceId: null, parentAgentId: null, provider: "codex", cwd: "/tmp/repo", title: "Fix login", background: false, metadata: { botwise: { botId: bot } }, ...fields });
const call = (tool: { execute: (input: never, context: never) => unknown }, args: unknown, who = agent(botId), paseo: unknown = {}) => tool.execute(args as never, { agent: who, paseo, signal: new AbortController().signal } as never) as Promise<{ text?: string; isError?: boolean }>;
const byName = <T extends { name: string }>(tools: T[], name: string) => tools.find((tool) => tool.name === name)!;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "bots-tools-"));
  const bots = new BotStore(root);
  stores = { bots, items: new ItemStore(bots), automations: new AutomationStore(bots) };
  botId = (await bots.save(input)).id;
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("item tools", () => {
  it("adds, asks with options, comments and closes, telling the owner's notifier", async () => {
    const changed = vi.fn();
    const tools = itemTools(stores, changed);
    expect((await call(byName(tools, "bot_item_add"), { title: "Ship the fix", done_means: "Live for everyone" })).text).toBe("Added item #1: Ship the fix");
    const asked = await call(byName(tools, "bot_item_set"), { item: 1, status: "needs-you", comment: "Ready in #1287.", asks: [{ question: "Behind a flag?", options: ["Behind a flag | safer", "To everyone"], recommended: 1 }] });
    expect(asked.text).toContain("[Needs you] Ship the fix (asked: Behind a flag?)");
    const item = await stores.items.get(botId, 1);
    expect(item.questions[0]).toMatchObject({ recommended: 0, options: [{ label: "Behind a flag", detail: "safer" }, { label: "To everyone", detail: null }] });
    expect(item.chatId).toBe("chat-1");
    await call(byName(tools, "bot_item_comment"), { item: 1, text: "Worker passed." });
    expect((await call(byName(tools, "bot_item_done"), { item: 1 })).text).toContain("[Done]");
    expect(changed.mock.calls.map(([, changedItem]) => changedItem.status)).toEqual(["needs_you", "done"]);
    expect((await call(byName(tools, "bot_item_list"), {})).text).toBe("No items.");
    expect((await call(byName(tools, "bot_item_list"), { all: true })).text).toContain("#1 [Done]");
    expect((await call(byName(tools, "bot_item_show"), { item: 1 })).text).toContain("Done means: Live for everyone");
  });

  it("returns errors to the agent instead of throwing", async () => {
    const tools = itemTools(stores);
    expect(await call(byName(tools, "bot_item_set"), { item: 9, status: "done" })).toMatchObject({ isError: true, text: expect.stringContaining("No item #9") });
    expect(await call(byName(tools, "bot_item_add"), { title: "x" }, agent("other-aaaaaa", { metadata: {} }))).toMatchObject({ isError: true });
  });

  it("only ever touches the calling agent's own bot", async () => {
    const other = (await stores.bots.save({ ...input, name: "Other" })).id;
    await call(byName(itemTools(stores), "bot_item_add"), { title: "Mine" });
    await call(byName(itemTools(stores), "bot_item_add"), { title: "Theirs" }, agent(other));
    expect((await stores.items.list(botId)).map((item) => item.title)).toEqual(["Mine"]);
    expect((await stores.items.list(other)).map((item) => item.title)).toEqual(["Theirs"]);
  });
});

describe("memory, instructions and automation tools", () => {
  it("saves and reads topics only from owner chats while memory is on, and searches the chat log", async () => {
    const topic = byName(memoryTools(stores), "bot_memory_topic");
    const search = byName(memoryTools(stores), "bot_search_chats");
    expect((await call(topic, { action: "save", name: "release", text: "Tuesdays" })).text).toBe("Saved topic release.");
    expect((await call(topic, { action: "read", name: "release" })).text).toBe("Tuesdays\n");
    expect(await call(topic, { action: "save", name: "release", text: "x" }, agent(botId, { metadata: { botwise: { botId, source: "env" } } }))).toMatchObject({ isError: true, text: expect.stringContaining("cannot change") });
    expect((await call(search, { query: "anything" })).text).toBe("Nothing in the chat log matches.");
    await stores.bots.patch(botId, { memoryEnabled: false } as never);
    expect(await call(topic, { action: "list" })).toMatchObject({ isError: true, text: expect.stringContaining("off") });
    expect(await call(search, { query: "x" })).toMatchObject({ isError: true, text: expect.stringContaining("off") });
  });

  it("rejects a stale memory tool after memory is switched off without deleting notes", async () => {
    const [remember] = memoryTools(stores);
    await call(remember, { note: "Keep release notes short" });
    const before = await stores.bots.readFile(botId, "memory");
    await stores.bots.patch(botId, { memoryEnabled: false } as never);
    expect(await call(remember, { note: "This must not be saved" })).toMatchObject({ isError: true, text: expect.stringContaining("off") });
    expect(await stores.bots.readFile(botId, "memory")).toEqual(before);
  });

  it("remembers with the chat named, forgets, and keeps a Never section in instructions", async () => {
    const [remember, forget] = memoryTools(stores);
    await call(remember, { note: "Deploys need green CI" });
    expect((await stores.bots.readFile(botId, "memory")).text).toContain("Deploys need green CI (from Fix login)");
    expect((await call(forget, { fact: "need green CI" })).text).toBe("Removed 1 line.");
    const soul = await stores.bots.readFile(botId, "soul");
    await stores.bots.saveFile(botId, "soul", "# Scout\n\n## Never\n- push to main\n", soul.revision);
    const before = (await stores.bots.readFile(botId, "soul")).text;
    expect((await call(instructionsTool(stores), { text: "Triages bugs in acme/web.\n\n## How I work\n- Reads issues" })).text).toContain("await owner review");
    const next = (await stores.bots.readFile(botId, "soul")).text;
    expect(next).toBe(before);
    expect(next).toContain("## Never\n- push to main");
    const [proposal] = await new ProposalStore(stores.bots).list(botId);
    expect(proposal.change).toMatchObject({ kind: "profile", change: { soul: expect.stringContaining("Triages bugs in acme/web.") } });
    expect(proposal.change).toMatchObject({ change: { soul: expect.stringContaining("## Never\n- push to main") } });
  });

  it("always creates automations paused, for the owner to turn on, and lists them", async () => {
    const [create, list] = automationTools(stores);
    expect((await call(create, { name: "Digest", prompt: "Summarize", cron: "0 9 * * 1-5", owner_asked: true })).text).toContain("paused until your owner selects Resume");
    await call(create, { name: "Notes", prompt: "Write notes", cron: "0 16 * * 5", run_in: "workspace" });
    expect(create.input.safeParse({ name: "Old", prompt: "x", cron: "0 16 * * 5", run_in: "week" }).success).toBe(false);
    expect((await call(list, {})).text).toBe("No automations.");
    expect((await new ProposalStore(stores.bots).list(botId)).map((row) => row.state)).toEqual(["pending", "pending"]);
    expect(await call(create, { name: "Bad", prompt: "x", cron: "every day" })).toMatchObject({ isError: true });
  });

  it("caps look-around suggestions at five per run", async () => {
    const tool = suggestTool(stores, new Map());
    for (let i = 0; i < 5; i++) expect((await call(tool, { title: `S${i}`, why: "w", ask: "a" }, agent(botId, { id: "look-1" }))).text).toBe("Added.");
    expect(await call(tool, { title: "S6", why: "w", ask: "a" }, agent(botId, { id: "look-1" }))).toMatchObject({ isError: true });
    expect(await stores.automations.suggestions(botId)).toHaveLength(5);
  });

  it("starts a worker in a new worktree under the chat and links it to the item", async () => {
    const HOST_PROVIDERS = { waitForReady: async () => ({ entries: [{ provider: "claude", modes: [{ id: "auto" }] }, { provider: "codex", modes: [{ id: "auto-review" }] }, { provider: "opencode", modes: [{ id: "build" }] }] }) };
    await stores.items.add(botId, { title: "Fix tap", chatId: "chat-1" });
    const create = vi.fn(async (input: { agentId: string }) => ({ id: input.agentId }));
    expect(await call(workerTool(stores), { item: 1, title: "x", prompt: "Spec", branch: "fix/x" }, agent(botId, { cwd: root }), withWorkspaces({ agents: { create }, providers: HOST_PROVIDERS }))).toMatchObject({ isError: true, text: expect.stringContaining("not a git repository") });
    await mkdir(join(root, "repo", ".git"), { recursive: true });
    const result = await call(workerTool(stores), { item: 1, title: "Fix Safari tap", prompt: "Spec", branch: "fix/safari-tap" }, agent(botId, { cwd: join(root, "repo") }), withWorkspaces({ agents: { create }, providers: HOST_PROVIDERS }));
    expect(result.text).toBe(`Started worker ${create.mock.calls[0][0].agentId} on branch fix/safari-tap, linked to #1.`);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ parent: "chat-1", cwd: join(root, "repo"), metadata: { botwise: expect.objectContaining({ botId, source: "worker", item: 1 }) } }));
    expect(create.mock.calls[0][0]).not.toHaveProperty("worktree");
    const item = await stores.items.get(botId, 1);
    expect(item.status).toBe("working");
    expect(item.links).toContainEqual({ kind: "worker", ref: create.mock.calls[0][0].agentId, title: "Fix Safari tap" });
  });
});

describe("isOwnBookkeeping", () => {
  it("lets Botwise's own item and listing tools through and keeps everything else asking", () => {
    expect(isOwnBookkeeping({ name: "mcp__paseo__bot_item_add" })).toBe(true);
    expect(isOwnBookkeeping({ name: "bot_item_list" })).toBe(true);
    for (const name of ["mcp__paseo__bot_remember", "bot_forget", "bot_automation_create", "bot_worker_start", "bot_set_instructions", "Bash", "mcp__paseo__bot_item_add_evil", "mcp__other__bot_item_add", "x__bot_item_add"]) expect(isOwnBookkeeping({ name })).toBe(false);
  });

  it("matches on the structured MCP identity when the request carries one", () => {
    expect(isOwnBookkeeping({ name: "paseo.bot_item_add", mcp: { server: "paseo", tool: "bot_item_add" } })).toBe(true);
    expect(isOwnBookkeeping({ name: "bot_item_add", mcp: { server: "other", tool: "bot_item_add" } })).toBe(false);
  });
});

describe("toolIdentity", () => {
  it("prefers request.mcp, else reads the Claude form, else a bare name on Paseo's server", () => {
    expect(toolIdentity({ name: "mcp__paseo__x", mcp: { server: "linear", tool: "list_issues" } })).toEqual({ server: "linear", tool: "list_issues" });
    expect(toolIdentity({ name: "mcp__paseo__bot_item_add" })).toEqual({ server: "paseo", tool: "bot_item_add" });
    expect(toolIdentity({ name: "mcp__github__get__or_create" })).toEqual({ server: "github", tool: "get__or_create" });
    expect(toolIdentity({ name: "bot_item_add" })).toEqual({ server: "paseo", tool: "bot_item_add" });
    for (const name of ["x__bot_item_add", "mcp__paseo", "", null]) expect(toolIdentity({ name })).toBeNull();
  });
});
