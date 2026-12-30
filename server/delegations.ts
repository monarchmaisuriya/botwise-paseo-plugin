import { ownerStarted } from "./approvals";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { PluginHandlerContext, PluginHookAgent } from "@getpaseo/plugin/server";
import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { BOT_METADATA_KEY } from "../shared/bots";
import { delegationSchema, type Delegation } from "../shared/workflows";
import { type BotStore, readJson } from "./store";
import { appBot } from "./workflow-tools";
import { runtimeConfig } from "./providers";
import { lastTurnText } from "./automation-runs";
import { botChatsWorkspace } from "./placement";

type Paseo = PluginHandlerContext["paseo"];

export class DelegationStore {
  constructor(private readonly bots: BotStore) {}
  private path(botId: string) { return join(this.bots.dir(botId), "delegations.json"); }
  async recover(botId: string): Promise<void> {
    await this.change(botId, (rows) => {
      for (const task of rows) {
        if (["creating", "running"].includes(task.state)) { task.state = "uncertain"; task.result ??= "Tracking was interrupted. Inspect the existing task agent; it has not been relaunched."; }
        if (task.delivery === "sending") task.delivery = "uncertain";
      }
    });
  }
  async list(botId: string): Promise<Delegation[]> {
    await this.bots.get(botId);
    return readJson(this.path(botId), z.array(delegationSchema), []);
  }
  private change<T>(botId: string, action: (rows: Delegation[]) => T): Promise<T> {
    return this.bots.serialize(async () => {
      const rows = await this.list(botId);
      const result = action(rows);
      await this.bots.writeAtomic(this.path(botId), JSON.stringify(rows, null, 2));
      return result;
    });
  }
  async start(paseo: Paseo, agent: PluginHookAgent, input: { target: string; task: string; title: string }): Promise<Delegation> {
    const sourceBotId = appBot(agent);
    const origin = agent.metadata[BOT_METADATA_KEY];
    if (agent.background || !ownerStarted({source:"app"}, agent.metadata) || (origin && typeof origin === "object" && "home" in origin)) throw new Error("Delegate from a separate owner chat, not Home or an automated session.");
    const source = await this.bots.get(sourceBotId);
    if (!source.enabled) throw new Error("This bot is paused.");
    const candidates = (await this.bots.list()).filter((bot) => bot.id === input.target || bot.name.toLowerCase() === input.target.toLowerCase());
    if (candidates.length !== 1) throw new Error("Name exactly one bot by its unique ID from bot_list.");
    const target = candidates[0];
    if (!target.enabled) throw new Error("The target bot is paused.");
    const metadata = agent.metadata[BOT_METADATA_KEY];
    const raw = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? Reflect.get(metadata, "ancestry") : undefined;
    const ancestry = z.array(z.string()).max(8).parse(raw ?? []);
    if (target.id === sourceBotId || ancestry.includes(target.id)) throw new Error("Delegation would create a cycle.");
    if (ancestry.length >= 7) throw new Error("Delegation has reached the maximum depth of 8 bots.");
    const row: Delegation = { id: randomUUID(), sourceBotId, targetBotId: target.id, parentAgentId: agent.id, agentId: randomUUID(), title: input.title, prompt: input.task, ancestry: [...ancestry, sourceBotId], state: "creating", delivery: "pending", result: null, createdAt: new Date().toISOString() };
    await this.change(sourceBotId, (rows) => {
      if (rows.filter((task) => ["creating", "running"].includes(task.state)).length >= 20) throw new Error("This bot already has 20 open delegated tasks.");
      if (rows.length >= 500) throw new Error("Delegation history has reached 500 records. Export or review it before starting more tasks.");
      rows.unshift(row);
    });
    try {
      const workspaceId = await botChatsWorkspace(paseo, this.bots, target);
      const child = await paseo.workspaces.ref(workspaceId).agents.create({ agentId: row.agentId!, idempotencyKey: `botwise-delegation:${row.id}`, config: runtimeConfig(target), background: false, parent: agent.id, title: input.title, prompt: input.task, metadata: { [BOT_METADATA_KEY]: { botId: target.id, source: "app", delegationId: row.id, delegationOwner: sourceBotId, ancestry: row.ancestry } } });
      return await this.change(sourceBotId, (rows) => {
        const task = rows.find((task) => task.id === row.id)!;
        task.agentId = child.id;
        if (task.state === "creating") task.state = "running";
        return task;
      });
    } catch (error) {
      await this.change(sourceBotId, (rows) => { const task = rows.find((task) => task.id === row.id)!; task.state = "uncertain"; task.result = `Could not confirm agent creation: ${error instanceof Error ? error.message : String(error)}`; });
      throw error;
    }
  }

  async finish(paseo: Paseo, agent: PluginHookAgent, outcome: { kind: string; error?: { message: string } }, turnId: string | null): Promise<void> {
    const metadata = agent.metadata[BOT_METADATA_KEY];
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return;
    const owner = Reflect.get(metadata, "delegationOwner");
    const id = Reflect.get(metadata, "delegationId");
    if (typeof owner !== "string" || typeof id !== "string") return;
    const task = (await this.list(owner)).find((row) => row.id === id);
    if (!task || task.agentId !== agent.id || task.targetBotId !== Reflect.get(metadata, "botId") || !["creating", "running"].includes(task.state)) return;
    const text = await lastTurnText(paseo, agent.id, turnId);
    const result = outcome.kind === "completed" && text.trim() ? text : `Delegated task ${outcome.kind}: ${outcome.error?.message ?? "No confirmed result was available."}`;
    const claimed = await this.change(owner, (rows) => {
      const row = rows.find((entry) => entry.id === id)!;
      if (!["creating", "running"].includes(row.state)) return false;
      row.result = result;
      row.state = outcome.kind === "completed" && text.trim() ? "completed" : "failed";
      row.delivery = "sending";
      return true;
    });
    if (!claimed) return;
    try {
      await paseo.agents.ref(task.parentAgentId).send(`[Botwise delegated task: ${task.title}]\n${result}`, { sourceAgentId: agent.id, messageId: `botwise-delegation:${task.id}`, activeTurnBehavior: "queue" });
      await this.change(owner, (rows) => { rows.find((row) => row.id === id)!.delivery = "delivered"; });
    } catch (error) {
      await this.change(owner, (rows) => { rows.find((row) => row.id === id)!.delivery = "uncertain"; });
      console.error(`botwise: delegated result ${id} delivery uncertain: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

export function delegationTools(bots: BotStore) {
  const tasks = new DelegationStore(bots);
  return [
    defineAgentTool({ name: "bot_list", description: "List named bots on this host and their specialist delegation notes. Use the returned ID for handoffs.", input: z.object({}), execute: async (_input, { agent }) => {
      const own = appBot(agent);
      return { text: JSON.stringify((await bots.list()).filter((bot) => bot.enabled && bot.id !== own).map((bot) => ({ id: bot.id, name: bot.name, note: bot.delegationNote }))) };
    } }),
    defineAgentTool({ name: "bot_delegate", description: "Give a task to another named bot on this host, with that bot's role, memory, Skills and model. Returns a task ID; the first confirmed result is sent back here. This is not the isolated code-worker tool.", input: z.object({ target: z.string().min(1).max(100), task: z.string().min(1).max(8_000), title: z.string().min(1).max(120) }), execute: async (input, { agent, paseo }) => ({ text: JSON.stringify(await tasks.start(paseo, agent, input)) }) }),
    defineAgentTool({ name: "bot_delegation_status", description: "Inspect your bot's delegated task and saved result. Uncertain results are not automatically sent or tasks relaunched.", input: z.object({ id: z.string().min(1) }), execute: async ({ id }, { agent }) => {
      const task = (await tasks.list(appBot(agent))).find((row) => row.id === id && row.parentAgentId === agent.id);
      if (!task) throw new Error("This task does not belong to this chat.");
      return { text: JSON.stringify(task) };
    } }),
  ];
}
