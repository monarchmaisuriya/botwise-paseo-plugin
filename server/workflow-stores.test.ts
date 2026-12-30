import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { BotStore } from "./store";
import { SkillStore, previewSkill } from "./skills";
import { memoriseStatus } from "./memorise-status";
import { ProposalStore } from "./proposals";
import { DelegationStore } from "./delegations";
import { AutomationStore } from "./automations";
import { runtimeConfig } from "./providers";
import { workflowTools } from "./workflow-tools";
import { ItemStore } from "./items";
import { withWorkspaces } from "./test-host";

let root: string;
let bots: BotStore;
let botId: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "botwise-workflows-"));
  bots = new BotStore(join(root, "botwise"));
  botId = (await bots.save({ name: "Scout", purpose: "Review", provider: "claude", model: "test", modeId: null, enabled: true })).id;
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("claims background result delivery only once across concurrent completion hooks", async () => {
  const automations = new AutomationStore(bots);
  const automation = await automations.create(botId, { name: "Digest", prompt: "Summarize", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "background", active: false });
  await automations.record(botId, automation.id, { at: "run", status: "running", agentId: "child", note: null, outcome: "running", turnId: "turn" });
  const claimed = await Promise.all([automations.completeTurn(botId, automation.id, "run", "child", "turn", "succeeded", null, true), automations.completeTurn(botId, automation.id, "run", "child", "turn", "succeeded", null, true)]);
  expect(claimed).toEqual([true, false]);
  expect((await automations.list(botId))[0].runs[0]).toMatchObject({ outcome: "succeeded", delivery: "sending" });
  await automations.recover(botId);
  expect((await automations.list(botId))[0].runs[0].delivery).toBe("uncertain");
});

it("does not deliver mismatched turns and retains background runtime settings", async () => {
  const automations = new AutomationStore(bots);
  const runtime = { provider: "claude", model: "test", modeId: null, thinkingOptionId: "deep", providerOptions: {} };
  const automation = await automations.create(botId, { name: "Digest", prompt: "Summarize", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "background", runtime, active: false });
  expect((await automations.list(botId))[0].runtime).toEqual(runtime);
  await automations.record(botId, automation.id, { at: "run", status: "running", agentId: "child", note: null, outcome: "waiting_permission", turnId: null });
  await automations.beginTurn(botId, automation.id, "run", "child", "first");
  expect(await automations.completeTurn(botId, automation.id, "run", "wrong-agent", "first", "succeeded", null, true)).toBe(false);
  expect(await automations.completeTurn(botId, automation.id, "run", "child", "later", "succeeded", null, true)).toBe(false);
  expect(await automations.completeTurn(botId, automation.id, "run", "child", "first", "succeeded", null, true)).toBe(true);
});

it("claims the first completion even when turn registration arrives later", async () => {
  const automations = new AutomationStore(bots);
  const automation = await automations.create(botId, { name: "Digest", prompt: "Summarize", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "background", active: false });
  await automations.record(botId, automation.id, { at: "run", status: "running", agentId: "child", note: null, outcome: "running", turnId: null });
  expect(await automations.completeTurn(botId, automation.id, "run", "child", "first", "succeeded", null, true)).toBe(true);
  await automations.beginTurn(botId, automation.id, "run", "child", "first");
  expect((await automations.list(botId))[0].runs[0]).toMatchObject({ turnId: "first", delivery: "sending", outcome: "succeeded" });
});

it("applies a reviewed change once and never replays an interrupted application", async () => {
  const proposals = new ProposalStore(bots);
  const proposal = await proposals.create(botId, "chat", "New Skill", { kind: "skill", change: { action: "save", id: "review", text: "Review", revision: "" } });
  let applied = 0;
  const apply = async () => { applied++; return "saved"; };
  expect((await proposals.decide(botId, proposal.id, "approve", apply)).state).toBe("applied");
  await proposals.decide(botId, proposal.id, "approve", apply);
  expect(applied).toBe(1);
  const interrupted = await proposals.create(botId, "chat", "Interrupted", { kind: "skill", change: { action: "save", id: "other", text: "Other", revision: "" } });
  const rows = await proposals.list(botId);
  rows.find((row) => row.id === interrupted.id)!.state = "applying";
  await writeFile(join(bots.dir(botId), "proposals.json"), JSON.stringify(rows));
  await new ProposalStore(bots).recover(botId);
  expect((await new ProposalStore(bots).decide(botId, interrupted.id, "approve", apply)).state).toBe("uncertain");
  expect(applied).toBe(1);
});

it("keeps completion unread until the exact result and chat are acknowledged", async () => {
  await bots.recordResult(botId, "chat-a", false);
  const first = (await bots.get(botId)).unreadResult!;
  await bots.recordResult(botId, "chat-b", true);
  await bots.acknowledgeResult(botId, first.id, first.agentId);
  const latest = (await bots.get(botId)).unreadResult!;
  expect(latest.agentId).toBe("chat-b");
  await bots.acknowledgeResult(botId, latest.id, "wrong-chat");
  expect((await bots.get(botId)).unreadResult).toEqual(latest);
  await bots.acknowledgeResult(botId, latest.id, "chat-b");
  expect((await bots.get(botId)).unreadResult).toBeNull();
});

it("retains full runtime settings for new agents and rejects Home overrides", async () => {
  const bot = await bots.get(botId);
  const config = runtimeConfig({ ...bot, thinkingOptionId: "deep", providerOptions: { fast: false } });
  expect(config).toEqual({ provider: "claude/test", thinkingOptionId: "deep", options: { fast: false } });
  const automations = new AutomationStore(bots);
  expect(() => automations.create(botId, { name: "Bad", prompt: "x", schedule: { kind: "daily", time: "09:00", day: 1, cron: "", timezone: "Invalid/Zone" }, runIn: "workspace", active: false })).toThrow("timezone");
  expect(() => automations.create(botId, { name: "Bad", prompt: "x", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "home", active: false, runtime: { provider: "claude", model: "test", modeId: null, thinkingOptionId: null, providerOptions: {} } })).toThrow("Home Chat");
});

it("rejects named-bot self-delegation before creating an agent", async () => {
  const tasks = new DelegationStore(bots);
  const agent = { id: "parent", provider: "claude", cwd: root, workspaceId: null, parentAgentId: null, title: null, background: false, metadata: { botwise: { botId, source: "app" } } };
  await expect(tasks.start({} as never, agent, { target: botId, title: "Loop", task: "Repeat" })).rejects.toThrow("cycle");
  expect(await tasks.list(botId)).toEqual([]);
});

it("does not let external chats use private management tools or disabled Skill content", async () => {
  const skills = new SkillStore(bots);
  const [skill] = await skills.change(botId, { action: "save", id: "private-review", text: "Private workflow canary", revision: "" });
  await skills.change(botId, { action: "toggle", id: skill.id, enabled: false, revision: skill.revision });
  const tools = workflowTools({ bots, automations: new AutomationStore(bots), items: new ItemStore(bots) });
  const context = { agent: { id: "external", provider: "claude", cwd: root, workspaceId: null, parentAgentId: null, title: null, background: false, metadata: { botwise: { botId, source: "env" } } }, paseo: {}, signal: new AbortController().signal };
  const propose = tools.find((tool) => tool.name === "bot_propose_profile")!;
  await expect(propose.execute({ name: "Changed" } as never, context as never)).rejects.toThrow("owner-started");
  const read = tools.find((tool) => tool.name === "bot_read_skill")!;
  await expect(read.execute({ id: skill.id } as never, context as never)).rejects.toThrow("missing or disabled");
  expect((await bots.get(botId)).name).toBe("Scout");
  expect(await new ProposalStore(bots).list(botId)).toEqual([]);
});

it("retains a delegation result that completes before agent creation returns", async () => {
  const tasks = new DelegationStore(bots);
  const target = await bots.save({ name: "Writer", purpose: "Write", provider: "claude", model: "test", modeId: null, enabled: true });
  const parent = { id: "parent", provider: "claude", cwd: root, workspaceId: null, parentAgentId: null, title: null, background: false, metadata: { botwise: { botId, source: "app" } } };
  const delivered: string[] = [];
  const paseo = withWorkspaces({ agents: {
    ref: () => ({ timeline: { refetch: async () => ({ entries: [{ turnId: "first", item: { type: "assistant_message", text: "Reviewed successfully" } }] }) }, send: async (text: string) => { delivered.push(text); } }),
    create: async (input: { agentId: string; metadata: Record<string, unknown> }) => {
      await tasks.finish(paseo as never, { ...parent, id: input.agentId, metadata: input.metadata } as never, { kind: "completed" }, "first");
      return { id: input.agentId };
    },
  } });
  const { specialistItems } = await import("./crew");
  const attached = specialistItems(await bots.list(), "Writer").items[0];
  expect(attached.text).toContain(target.id);
  const result = await tasks.start(paseo as never, parent, { target: attached.id, task: "Review this", title: "Review" });
  expect(result.state).toBe("completed");
  expect(result.delivery).toBe("delivered");
  expect(delivered).toEqual(["[Botwise delegated task: Review]\nReviewed successfully"]);
});

it("does not regress a terminal automation outcome and marks interrupted tracking unknown", async () => {
  const automations = new AutomationStore(bots);
  const automation = await automations.create(botId, { name: "Review", prompt: "Review", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "workspace", active: false });
  await automations.record(botId, automation.id, { at: "one", status: "running", agentId: null, note: null, outcome: "running" });
  await automations.finish(botId, automation.id, "one", { status: "succeeded", outcome: "succeeded", agentId: "child" });
  await automations.finish(botId, automation.id, "one", { status: "running", outcome: "running", agentId: "child" });
  expect((await automations.list(botId))[0].runs[0].outcome).toBe("succeeded");
  await automations.record(botId, automation.id, { at: "two", status: "running", agentId: "other", note: null, outcome: "waiting_permission" });
  await automations.recover(botId);
  await automations.beginTurn(botId, automation.id, "two", "other", "later-user-turn");
  await automations.completeTurn(botId, automation.id, "two", "other", "later-user-turn", "succeeded", null);
  await automations.finish(botId, automation.id, "two", { status: "running", outcome: "waiting_permission" });
  expect((await automations.list(botId))[0].runs[0].outcome).toBe("unknown");
  expect((await automations.list(botId))[0].runs[1].outcome).toBe("succeeded");
});

it("keeps private Skills scoped to the selected bot and rejects stale edits", async () => {
  const skills = new SkillStore(bots);
  const other = await bots.save({ name: "Writer", purpose: "Write", provider: "claude", model: "test", modeId: null, enabled: true });
  const [saved] = await skills.change(botId, { action: "save", id: "review", text: "# Review\nRead the diff.", revision: "" });
  expect(await skills.list(other.id)).toEqual([]);
  await expect(skills.change(botId, { action: "save", id: "review", text: "Overwrite", revision: "wrong" })).rejects.toThrow("changed since");
  expect((await skills.list(botId))[0].text).toBe("# Review\nRead the diff.");
  await skills.change(botId, { action: "toggle", id: "review", enabled: false, revision: saved.revision });
  expect((await skills.list(botId))[0].enabled).toBe(false);
});

it("restores a Skill's previous content without losing the current version", async () => {
  const skills = new SkillStore(bots);
  const [original] = await skills.change(botId, { action: "save", id: "review", text: "Original", revision: "" });
  const [edited] = await skills.change(botId, { action: "save", id: "review", text: "Edited", revision: original.revision });
  const [restored] = await skills.change(botId, { action: "restore", id: "review", revision: edited.revision });
  expect(restored.text).toBe("Original");
  expect(restored.canRestore).toBe(true);
});

it("rejects unreadable Skill text without damaging the existing inventory", async () => {
  const skills = new SkillStore(bots);
  const [saved] = await skills.change(botId, { action: "save", id: "review", text: "Readable", revision: "" });
  await expect(skills.change(botId, { action: "save", id: "review", text: "Bad\u0000text", revision: saved.revision })).rejects.toThrow("text");
  expect((await skills.list(botId))[0].text).toBe("Readable");
});

it("invalidates a Skill preview when enabled state changes and materializes restored text", async () => {
  const skills = new SkillStore(bots);
  const [first] = await skills.change(botId, { action: "save", id: "review", text: "First", revision: "" });
  const [second] = await skills.change(botId, { action: "save", id: "review", text: "Second", revision: first.revision });
  const proposal = await new ProposalStore(bots).create(botId, "chat", "Restore", { kind: "skill", change: { action: "restore", id: "review", revision: second.revision } });
  expect(proposal.before).toBe("Second");
  expect(proposal.change).toMatchObject({ kind: "skill", change: { action: "save", text: "First" } });
  await skills.change(botId, { action: "toggle", id: "review", enabled: false, revision: second.revision });
  await expect(skills.change(botId, { action: "delete", id: "review", revision: second.revision })).rejects.toThrow("changed since");
});

it("rejects an approved automation snapshot after a concurrent owner change", async () => {
  const automations = new AutomationStore(bots);
  const original = await automations.create(botId, { name: "Review", prompt: "Old", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "workspace", active: false });
  await automations.update(botId, original.id, { prompt: "Owner edited" });
  await expect(automations.reviewed(botId, original.id, JSON.stringify(original), "delete")).rejects.toThrow("changed since");
  expect((await automations.list(botId))[0].prompt).toBe("Owner edited");
});

it("rejects linked Skill files instead of reading their targets", async () => {
  const folder = join(bots.dir(botId), "skills", "linked");
  await mkdir(folder, { recursive: true });
  await writeFile(join(root, "private.md"), "Private");
  await symlink(join(root, "private.md"), join(folder, "SKILL.md"));
  await expect(new SkillStore(bots).list(botId)).rejects.toThrow();
});

it("previews a local Skill as text without executing it", async () => {
  const folder = join(root, "import");
  await mkdir(folder);
  await writeFile(join(folder, "SKILL.md"), "# Imported\nA reusable workflow");
  expect((await previewSkill(folder)).text).toBe("# Imported\nA reusable workflow");
  await expect(previewSkill("https://example.com/SKILL.md")).rejects.toThrow("Only GitHub");
});

it("treats Memorise status as unavailable, available or unknown without writing bot settings", async () => {
  const before = await bots.get(botId);
  expect((await memoriseStatus(bots.root, 1_000_000)).status).toBe("unavailable");
  const interop = join(root, "memorise", "interop", "v1");
  await mkdir(interop, { recursive: true });
  await writeFile(join(interop, "status.json"), JSON.stringify({ version: 1, plugin: "memorise", writtenAt: new Date(999_000).toISOString() }));
  expect((await memoriseStatus(bots.root, 1_000_000)).status).toBe("available");
  expect((await memoriseStatus(bots.root, 2_000_000)).status).toBe("unavailable");
  await writeFile(join(interop, "status.json"), "not json");
  expect((await memoriseStatus(bots.root, 1_000_000)).status).toBe("unknown");
  expect(await bots.get(botId)).toEqual(before);
});

it("requires approval before a learned Skill becomes reusable and leaves rejected text out", async () => {
  const { decideProposal } = await import("./workflow-rpc");
  const stores = { bots, automations: new AutomationStore(bots), items: new ItemStore(bots) };
  const tools = workflowTools(stores);
  const context = { agent: { id: "owner-chat", metadata: { botwise: { botId, source: "app" } } } } as never;
  const propose = tools.find(t => t.name === "bot_propose_skill")!;
  const services = { getStores: async () => stores } as never;
  const proposals = new ProposalStore(bots);
  const skill = { action:"save",id:"release-check",text:"Check the release notes",revision:"" };
  await propose.execute({ change:skill } as never,context);
  const first = (await proposals.list(botId))[0];
  expect(await new SkillStore(bots).list(botId)).toEqual([]);
  await decideProposal(services,{} as never,botId,first.id,"reject");
  expect(await new SkillStore(bots).list(botId)).toEqual([]);
  await propose.execute({ change:skill } as never,context);
  const next = (await proposals.list(botId)).find(row => row.id !== first.id)!;
  await decideProposal(services,{} as never,botId,next.id,"approve");
  const read = tools.find(t => t.name === "bot_read_skill")!;
  expect(await read.execute({ id:skill.id } as never,context)).toMatchObject({ text:expect.stringContaining(skill.text) });
});
