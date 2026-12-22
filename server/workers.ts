import type { PluginHandlerContext, PluginHookAgent } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { BOT_METADATA_KEY, type Bot } from "../shared/bots";
import { isOpen, isProtectedWorker, type Item, type WorkerAttempt } from "../shared/items";
import { ownerStarted } from "./approvals";
import { binding } from "./hooks";
import type { ItemStore } from "./items";
import { workerConfig } from "./providers";
import { type BotStore, revisionOf } from "./store";
import { workerWorkspace } from "./placement";

type Paseo = PluginHandlerContext["paseo"];
export type WorkerInput = { item: number; title: string; prompt: string; branch: string; base?: string };
const inputSchema = z.object({ item: z.number().int().positive(), title: z.string().trim().min(1).max(120), prompt: z.string().trim().min(1).max(8_000), branch: z.string().regex(/^[A-Za-z0-9._/-]{1,80}$/), base: z.string().trim().min(1).max(120).optional() });
const UNKNOWN_NOTE = "Worker creation or tracking could not be confirmed. Inspect the exact linked agent; it has not been relaunched and may still be running.";
export const workerRevision = (row: WorkerAttempt): string => revisionOf(JSON.stringify(row));
// Where a worker-ended notice goes. homeChat may create the Home Chat, which writes bot.json, so it is called
// outside the bot lock; send queues the message, and messageId makes a repeated send a no-op on the host.
export type NoticeSender = { homeChat(bot: Bot): Promise<string>; send(agentId: string, text: string, messageId: string): Promise<void> };

function outcomeText(outcome: { kind: string; error?: { message: string } }): string {
  return outcome.kind === "completed" ? "completed" : outcome.kind === "failed" ? `failed: ${outcome.error?.message ?? "no error message"}` : outcome.kind;
}

export function workerNotice(item: Item, row: WorkerAttempt, outcome: { kind: string; error?: { message: string } }): string {
  return `[Botwise: worker "${row.title}" for item #${item.number} ${item.title}, started from chat ${row.parentAgentId}, ended (${outcomeText(outcome)}). Deliverable not verified. This worker may run again; later turns are not reported. Check its branch ${row.branch} and update the item.]`;
}

function stamp(item: Item, row: WorkerAttempt, now: string): void {
  row.updatedAt = now;
  item.updatedAt = now;
}

function attempt(item: Item, id: string): WorkerAttempt {
  const row = item.workers?.find((row) => row.id === id);
  if (!row) throw new Error("That worker attempt does not belong to this item.");
  return row;
}

function matches(row: WorkerAttempt, agent: { id: string; metadata?: unknown }): boolean {
  const values = agent.metadata;
  const metadata = values && typeof values === "object" ? Reflect.get(values, BOT_METADATA_KEY) : null;
  return agent.id === row.agentId && metadata !== null && typeof metadata === "object" && !Array.isArray(metadata)
    && Reflect.get(metadata, "source") === "worker" && Reflect.get(metadata, "botId") === row.botId
    && Reflect.get(metadata, "item") === row.item && Reflect.get(metadata, "workerAttemptId") === row.id
    && Reflect.get(metadata, "workerParentAgentId") === row.parentAgentId;
}

function link(item: Item, row: WorkerAttempt, now: string): void {
  if (!item.links.some((entry) => entry.kind === "worker" && entry.ref === row.agentId)) {
    item.links.push({ kind: "worker", ref: row.agentId, title: row.title });
    item.events.push({ id: randomUUID(), at: now, by: "botwise", kind: "linked", text: row.title, status: null });
  }
  row.linkedAt ??= now;
  if (row.phase === "creating" || (row.phase === "unknown" && row.acknowledgedAt === null)) row.phase = "linked";
  if (item.status === "planned") {
    item.status = "working";
    item.events.push({ id: randomUUID(), at: now, by: "botwise", kind: "status", text: "In progress", status: "working" });
  }
  stamp(item, row, now);
}

export class WorkerStore {
  constructor(private readonly bots: BotStore, private readonly items: ItemStore, private readonly sendNotice: NoticeSender | null = null) {}

  async start(paseo: Paseo, agent: PluginHookAgent, input: WorkerInput): Promise<WorkerAttempt> {
    const bound = binding(agent.metadata);
    // Automation and webhook runs and delegated chats run on text the owner did not write; their workers would get the
    // bot's tools and a mode that does not ask, so only chats the owner started may start workers.
    if (!bound || !ownerStarted(bound, agent.metadata)) throw new Error("Only an owner-started bot chat can start workers.");
    const spec = inputSchema.parse(input);
    const bot = await this.bots.get(bound.botId);
    const provider = bot.provider.split("/")[0];
    const modes = bot.workerMode.kind === "fast" ? ((await paseo.providers.waitForReady()).entries.find((entry) => entry.provider === provider)?.modes ?? []).map((mode) => mode.id) : [];
    const config = workerConfig(bot, modes);
    const now = new Date().toISOString();
    const row: WorkerAttempt = { id: randomUUID(), agentId: randomUUID(), botId: bot.id, item: spec.item, parentAgentId: agent.id, title: spec.title, prompt: spec.prompt, branch: spec.branch, base: spec.base ?? null, cwd: agent.cwd, phase: "creating", createdAt: now, updatedAt: now, linkedAt: null, endedAt: null, note: null, acknowledgedAt: null, acknowledgementNote: null };
    await this.items.changeWorker(bot.id, spec.item, (item, file, currentBot) => {
      if (!currentBot.enabled) throw new Error("This bot is paused.");
      if (!isOpen(item.status)) throw new Error("This item is closed. Reopen it before starting another worker.");
      if ((item.workers ?? []).filter(isProtectedWorker).length >= 8) throw new Error("This item has 8 active or unknown workers. Inspect or acknowledge them before starting more.");
      if (file.items.flatMap((entry) => entry.workers ?? []).filter(isProtectedWorker).length >= 32) throw new Error("This bot has 32 active or unknown workers. Inspect or acknowledge them before starting more.");
      (item.workers ??= []).push(row);
      item.updatedAt = now;
    });
    try {
      const workspaceId = await workerWorkspace(paseo, bot, row);
      const child = await paseo.workspaces.ref(workspaceId).agents.create({ agentId: row.agentId, idempotencyKey: `botwise-worker:${row.id}`, clientMessageId: `botwise-worker:${row.id}:initial`, config, background: false, parent: row.parentAgentId, title: row.title, prompt: row.prompt, metadata: { [BOT_METADATA_KEY]: { botId: bot.id, source: "worker", item: row.item, workerAttemptId: row.id, workerParentAgentId: row.parentAgentId } } });
      if (child.id !== row.agentId) throw new Error("The host returned a different worker identity; the reserved identity remains unknown.");
      return await this.items.changeWorker(bot.id, row.item, (item) => {
        const saved = attempt(item, row.id);
        link(item, saved, new Date().toISOString());
        return structuredClone(saved);
      });
    } catch (error) {
      await this.items.changeWorker(bot.id, row.item, (item) => {
        const saved = attempt(item, row.id);
        if (saved.phase === "ended" || saved.acknowledgedAt !== null) return;
        saved.phase = "unknown";
        saved.note = `${UNKNOWN_NOTE} ${error instanceof Error ? error.message : String(error)}`.slice(0, 2_000);
        stamp(item, saved, new Date().toISOString());
      });
      throw error;
    }
  }

  async recover(botId: string): Promise<void> {
    for (const item of await this.items.list(botId)) {
      if (!item.workers?.some((row) => row.phase === "creating" || row.phase === "linked")) continue;
      await this.items.changeWorker(botId, item.number, (current) => {
        for (const row of current.workers ?? []) {
          if (row.phase !== "creating" && row.phase !== "linked") continue;
          row.phase = "unknown";
          row.note = UNKNOWN_NOTE;
          stamp(current, row, new Date().toISOString());
        }
      });
    }
    for (const item of await this.items.list(botId)) {
      if (!item.workers?.some((row) => row.notice?.delivery === "sending")) continue;
      await this.items.changeWorker(botId, item.number, (current) => {
        for (const row of current.workers ?? []) if (row.notice?.delivery === "sending") row.notice = { delivery: "uncertain", note: "Notice delivery was interrupted; it has not been resent." };
      });
    }
  }

  async finish(agent: PluginHookAgent, outcome: { kind: string; error?: { message: string } }, _turnId: string | null = null): Promise<void> {
    const bound = binding(agent.metadata);
    const metadata = agent.metadata[BOT_METADATA_KEY];
    if (!bound || bound.source !== "worker" || !metadata || typeof metadata !== "object" || Array.isArray(metadata)) return;
    const number = Reflect.get(metadata, "item");
    const id = Reflect.get(metadata, "workerAttemptId");
    if (typeof number !== "number" || typeof id !== "string") return;
    const item = (await this.items.list(bound.botId)).find((entry) => entry.number === number);
    const row = item?.workers?.find((entry) => entry.id === id);
    if (!row || !matches(row, agent)) return;
    const claim = await this.items.changeWorker(bound.botId, number, (current, _file, bot) => {
      const saved = attempt(current, id);
      if (saved.phase === "ended" || saved.acknowledgedAt !== null || !matches(saved, agent)) return null;
      const now = new Date().toISOString();
      link(current, saved, now);
      saved.phase = "ended";
      saved.endedAt = now;
      saved.note = (outcome.kind === "completed" ? "Worker turn finished; deliverable not verified. The native agent may run again." : `Worker turn ended (${outcome.kind}): ${outcome.error?.message ?? "Inspect the native agent for details."}`).slice(0, 2_000);
      if (!this.sendNotice || !bot.wakeOnEvents) return null;
      saved.notice = { delivery: "sending", note: null };
      return { text: workerNotice(current, saved, outcome), messageId: `botwise-worker:${saved.id}` };
    });
    if (claim) await this.deliverNotice(bound.botId, number, id, claim.text, claim.messageId);
  }

  // Pause and send have one order, as for automation reports: a completed pause prevents the send.
  private async deliverNotice(botId: string, number: number, id: string, text: string, messageId: string): Promise<void> {
    let sending = false;
    let result: NonNullable<WorkerAttempt["notice"]>;
    try {
      const initial = await this.bots.get(botId);
      if (!initial.enabled) throw new Error("Bot paused; notice not sent.");
      const homeId = await this.sendNotice!.homeChat(initial);
      await this.bots.serialize(async () => {
        if (!(await this.bots.get(botId)).enabled) throw new Error("Bot paused; notice not sent.");
        sending = true;
        await this.sendNotice!.send(homeId, text, messageId);
      });
      result = { delivery: "sent", note: null };
      console.log(`botwise: worker ${id} notice -> sent`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result = sending ? { delivery: "uncertain", note: `Notice delivery uncertain: ${message}`.slice(0, 2_000) } : { delivery: "failed", note: message.slice(0, 2_000) };
      console.log(`botwise: worker ${id} notice -> ${result.delivery}: ${message}`);
    }
    await this.items.changeWorker(botId, number, (item) => { attempt(item, id).notice = result; });
  }

  async reconcile(paseo: Paseo, botId: string, number: number, id: string): Promise<WorkerAttempt> {
    const row = attempt(await this.items.get(botId, number), id);
    if (row.phase === "ended" || row.acknowledgedAt !== null) return structuredClone(row);
    const observed = await paseo.agents.ref(row.agentId).refresh();
    return this.items.changeWorker(botId, number, (item) => {
      const saved = attempt(item, id);
      if (saved.phase === "ended" || saved.acknowledgedAt !== null) return structuredClone(saved);
      if (observed && matches(saved, observed.agent)) link(item, saved, new Date().toISOString());
      else {
        saved.phase = "unknown";
        saved.note = `${UNKNOWN_NOTE} Exact native identity and ownership metadata were not confirmed.`;
        stamp(item, saved, new Date().toISOString());
      }
      return structuredClone(saved);
    });
  }

  async acknowledge(botId: string, number: number, id: string, expectedRevision: string, note: string): Promise<WorkerAttempt> {
    const reason = z.string().trim().min(1).max(2_000).parse(note);
    return this.items.changeWorker(botId, number, (item) => {
      const row = attempt(item, id);
      if (workerRevision(row) !== expectedRevision) throw new Error("This worker changed. Refresh it before acknowledging tracking.");
      if (row.phase !== "unknown" || row.acknowledgedAt !== null) throw new Error("Only an unacknowledged unknown worker can release tracking.");
      row.acknowledgedAt = new Date().toISOString();
      row.acknowledgementNote = reason;
      const warning = "Tracking acknowledged only; execution may still exist. Closed item history may now expire normally.";
      row.note = `${(row.note ?? UNKNOWN_NOTE).slice(0, 2_000 - warning.length - 1)} ${warning}`;
      stamp(item, row, row.acknowledgedAt);
      return structuredClone(row);
    });
  }
}
