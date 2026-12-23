import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { automationSaveRpc } from "../shared/bots";
import { proposalSchema } from "../shared/workflows";
import { AutomationStore, dispatchFingerprint } from "./automations";
import { ItemStore } from "./items";
import { registerHomeRpcs } from "./rpc-home";
import { BotStore } from "./store";

let root: string, botId: string, cwd: string;
let bots: BotStore, automations: AutomationStore;
let save: Function;
const input = { name: "Report", prompt: "Read the project", schedule: { kind: "daily" as const, time: "09:00", day: 1, cron: "", timezone: "UTC" }, runIn: "workspace" as const, active: true };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "botwise-folder-rpc-"));
  bots = new BotStore(root);
  const bot = await bots.save({ name: "Fixture", purpose: "Check", provider: "claude", model: "test", modeId: null, enabled: true });
  botId = bot.id;
  cwd = bot.cwd;
  await mkdir(join(cwd, "jobs", "research"), { recursive: true });
  automations = new AutomationStore(bots);
  const handlers = new Map<string, Function>();
  registerHomeRpcs({ handle: (contract: { name: string }, handler: Function) => handlers.set(contract.name, handler) } as never, { getStore: async () => bots, getStores: async () => ({ bots, automations, items: new ItemStore(bots) }), connect: () => {} } as never);
  save = handlers.get(automationSaveRpc.name)!;
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("saves an existing child folder through the owner RPC and persists it", async () => {
  const parsed = automationSaveRpc.input.parse({ botId, ...input, folder: "jobs/research" });
  const result = await save(parsed, { paseo: {} });
  expect(result.automation).toMatchObject({ name: "Report", folder: "jobs/research" });
  expect(await automations.list(botId)).toEqual([expect.objectContaining({ id: result.automation.id, folder: "jobs/research" })]);
});

it("refuses owner-only field injection at the reviewed store boundary", async () => {
  const original = await automations.create(botId, { ...input, folder: "jobs/research" });
  await expect(automations.reviewed(botId, original.id, JSON.stringify(original), "update", { folder: null, runIn: "home" } as never)).rejects.toThrow("owner-only");
  expect((await automations.list(botId))[0].folder).toBe("jobs/research");
});

it.each(["", ".", "..", "/tmp", "jobs/../research", "jobs/./research", "jobs//research", "jobs research", "jobs\\research", "jobs/", "a".repeat(201)])("rejects invalid folder syntax at the owner RPC schema: %s", (folder) => {
  const parsed = automationSaveRpc.input.safeParse({ botId, ...input, folder });
  expect(parsed.success).toBe(false);
  expect(parsed.error?.issues).toEqual(expect.arrayContaining([expect.objectContaining({ path: ["folder"] })]));
});

it("rejects an escaping symlink in the registered handler without changing the saved automation", async () => {
  const original = await automations.create(botId, { ...input, folder: "jobs/research" });
  const path = join(bots.dir(botId), "automations.json");
  const before = await readFile(path, "utf8");
  const outside = join(root, "outside");
  await mkdir(outside);
  await symlink(outside, join(cwd, "escape"));
  const parsed = automationSaveRpc.input.parse({ botId, id: original.id, ...input, folder: "escape" });
  await expect(save(parsed, { paseo: {} })).rejects.toThrow("outside the bot's working folder");
  expect(await readFile(path, "utf8")).toBe(before);
  expect(await automations.list(botId)).toEqual([original]);
});

it("rejects a Home Chat folder through the registered handler without creating an automation", async () => {
  const parsed = automationSaveRpc.input.parse({ botId, ...input, runIn: "home", folder: "jobs/research" });
  await expect(save(parsed, { paseo: {} })).rejects.toThrow("Home Chat runs use the bot's working folder");
  expect(await automations.list(botId)).toEqual([]);
});

it("rejects changing an existing folder automation to Home Chat without changing storage", async () => {
  const original = await automations.create(botId, { ...input, folder: "jobs/research" });
  const parsed = automationSaveRpc.input.parse({ botId, id: original.id, ...input, runIn: "home" });
  await expect(save(parsed, { paseo: {} })).rejects.toThrow("Home Chat runs use the bot's working folder");
  expect(await automations.list(botId)).toEqual([original]);
});

it("preserves the existing folder when an owner RPC update omits it", async () => {
  const original = await automations.create(botId, { ...input, folder: "jobs/research" });
  const parsed = automationSaveRpc.input.parse({ botId, id: original.id, ...input, name: "Renamed" });
  expect(parsed).not.toHaveProperty("folder");
  const result = await save(parsed, { paseo: {} });
  expect(result.automation).toMatchObject({ id: original.id, name: "Renamed", folder: "jobs/research" });
  expect(await automations.list(botId)).toEqual([expect.objectContaining({ name: "Renamed", folder: "jobs/research" })]);
});

it("clears the existing folder when an owner RPC update explicitly supplies null", async () => {
  const original = await automations.create(botId, { ...input, folder: "jobs/research" });
  const parsed = automationSaveRpc.input.parse({ botId, id: original.id, ...input, folder: null });
  const result = await save(parsed, { paseo: {} });
  expect(result.automation.folder).toBeNull();
  expect((await automations.list(botId))[0].folder).toBeNull();
});

it("preserves owner folder placement when a reviewed ordinary edit changes the name", async () => {
  const original = await automations.create(botId, { ...input, folder: "jobs/research" });
  const result = await automations.reviewed(botId, original.id, JSON.stringify(original), "update", { name: "Reviewed report" });
  expect(result).toMatchObject({ id: original.id, name: "Reviewed report", folder: "jobs/research" });
  expect(await automations.list(botId)).toEqual([expect.objectContaining({ name: "Reviewed report", folder: "jobs/research" })]);
});

it("strips a malicious folder extra from a proposal before applying its reviewed update", async () => {
  const original = await automations.create(botId, { ...input, folder: "jobs/research" });
  const proposal = proposalSchema.parse({ id: "proposal", botId, agentId: "fixture-agent", title: "Rename report", change: { kind: "automation-save", id: original.id, name: "Proposed report", prompt: input.prompt, schedule: input.schedule, runIn: input.runIn, runtime: null, expected: JSON.stringify(original), folder: "outside" }, state: "pending", createdAt: "2026-01-01T00:00:00.000Z", result: null });
  expect(proposal.change).not.toHaveProperty("folder");
  const change = proposal.change as Extract<typeof proposal.change, { kind: "automation-save" }>;
  const result = await automations.reviewed(botId, original.id, JSON.stringify(original), "update", change);
  expect(result).toMatchObject({ name: "Proposed report", folder: "jobs/research" });
  expect((await automations.list(botId))[0].folder).toBe("jobs/research");
});

it("rejects admission with the exact stale dispatch fingerprint after only the folder changes", async () => {
  const original = await automations.create(botId, { ...input, folder: "jobs/research" }, new Date("2026-01-01T00:00:00.000Z"));
  const expected = dispatchFingerprint(original);
  await automations.update(botId, original.id, { folder: "jobs" });
  const current = (await automations.list(botId))[0];
  expect(dispatchFingerprint(current)).not.toBe(expected);
  const result = await automations.admit(botId, original.id, "2026-01-02T09:00:00.000Z", { at: "2026-01-02T09:00:00.000Z", status: "running", agentId: null, note: null }, [], expected);
  expect(result).toEqual({ admitted: false, reason: "Automation settings changed since selection. Select the current configuration again.", run: null });
  expect(await automations.list(botId)).toEqual([current]);
  expect(current).toMatchObject({ folder: "jobs", lastSlot: "2026-01-01T00:00:00.000Z", runs: [] });
});
