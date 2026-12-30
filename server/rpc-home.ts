import { ownerContext } from "./proactivity";
import { specialist, fingerprint } from "./observation-routing";
import { PipelineStore } from "./pipeline-store";
import { freezePipelineBots } from "./pipeline-rpc";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import {
  automationActionRpc,
  automationSaveRpc,
  automationRunAcknowledgeRpc,
  type AutomationView,
  BOT_METADATA_KEY,
  type Bot,
  createFromTemplateRpc,
  homeChatRpc,
  homeHandoffAcknowledgeRpc,
  homeRpc,
  itemAnswerRpc,
  itemShowRpc,
  itemStatusRpc,
  workerInspectRpc,
  workerAcknowledgeRpc,
  lookNowRpc,
  MAX_SCANNED_AGENTS,
  memoryEditRpc,
  memoryHistoryRpc,
  patchBotRpc,
  schedulerPingRpc,
  suggestionActionRpc,
} from "../shared/bots";
import { type Automation, isOpen } from "../shared/items";
import { TEMPLATES } from "../shared/templates";
import { backgroundSupported, lookAround } from "./background";
import { collectConversations } from "./conversations";
import { describeSchedule, nextRun, scheduleFromCron } from "./cron";
import { ItemStore } from "./items";
import { FollowUpLedger } from "./follow-up";
import { answerMessage } from "./prompt";
import { type Services, withConnection, validateBot } from "./rpc";
import { nextLookAround, nextTidy } from "./scheduler";
import { TEMPLATE_SKILLS } from "./template-skills";
import { runtimeConfig } from "./providers";
import { WorkerStore } from "./workers";
import { revisionOf } from "./store";
import { resolveFolder } from "./automation-folder";

type PaseoApi = PluginHandlerContext["paseo"];

export function automationView(automation: Automation, now = new Date(), rows: readonly Automation[] = []): AutomationView {
  const after = automation.after ?? [];
  const interval = automation.schedule.everyMinutes;
  const nextInterval = interval ? new Date(Math.max(now.getTime(), Date.parse(automation.lastSlot ?? automation.createdAt) + interval * 60_000)) : null;
  return { ...automation, next: automation.active && !after.length ? (nextInterval ?? nextRun(automation.schedule, now))?.toISOString() ?? null : null, when: after.length ? `After ${after.map((id) => rows.find((row) => row.id === id)?.name ?? id).join(" and ")}` : describeSchedule(automation.schedule) };
}

function chatConfig(bot: Bot) {
  return runtimeConfig(bot);
}

// Sends Botwise's message (an answer, an automation's prompt) after the chat's running turn ends. A plugin's send
// counts as the owner's, which would interrupt the turn; waiting keeps the bot's work whole.
export async function sendWhenIdle(paseo: PaseoApi, agentId: string, text: string, timeoutMs = 10 * 60_000): Promise<void> {
  const handle = paseo.agents.ref(agentId);
  await handle.refresh();
  if (handle.status === "running" || handle.status === "initializing") await handle.waitForFinish(timeoutMs);
  await handle.send(text);
}

export async function queueHomePrompt(paseo: PaseoApi, agentId: string, text: string): Promise<void> {
  await paseo.agents.ref(agentId).send(text, { activeTurnBehavior: "queue" });
}

const homeChatLocks = new Map<string, Promise<string>>();

// The bot's Home Chat: one agent per bot, reused until it is archived. Created on first use. Calls for the same
// bot run one after another, so two callers never create two Home Chats. A paused bot's Home Chat can be
// opened, but nothing is sent to it.
export function ensureHomeChat(services: Services, paseo: PaseoApi, bot: Bot, prompt?: string): Promise<string> {
  const previous = homeChatLocks.get(bot.id) ?? Promise.resolve("");
  const next = previous.catch(() => "").then(() => openHomeChat(services, paseo, bot.id, prompt));
  homeChatLocks.set(bot.id, next);
  void next.finally(() => {
    if (homeChatLocks.get(bot.id) === next) homeChatLocks.delete(bot.id);
  }).catch(() => undefined);
  return next;
}

async function openHomeChat(services: Services, paseo: PaseoApi, botId: string, prompt?: string): Promise<string> {
  const { bots } = await services.getStores();
  const bot = await bots.get(botId);
  if (prompt?.trim() && !bot.enabled) throw new Error(`${bot.name} is paused. Resume it to send it work.`);
  if (bot.homeCreation) {
    const found = await paseo.agents.ref(bot.homeCreation.agentId).refresh();
    const metadata = found?.agent.metadata?.[BOT_METADATA_KEY];
    if (!found || found.agent.archivedAt || !metadata || typeof metadata !== "object" || Array.isArray(metadata) || metadata.botId !== bot.id || metadata.home !== true) throw new Error("Home Chat creation is uncertain. Inspect the recorded agent before starting another chat.");
    await bots.mark(bot.id, { homeChatId: bot.homeCreation.agentId });
    if (prompt?.trim()) throw new Error("Home Chat was recovered, but its initial prompt is uncertain. Inspect the chat and acknowledge the initial handoff before sending work again.");
    return bot.homeCreation.agentId;
  }
  if (bot.homeChatId) {
    const current = await paseo.agents.ref(bot.homeChatId).refresh();
    if (current && !current.agent.archivedAt) {
      if (prompt?.trim()) await queueHomePrompt(paseo, bot.homeChatId, prompt.trim());
      return bot.homeChatId;
    }
  }
  if (!bot.enabled) throw new Error(`${bot.name} is paused. Resume it to start a chat.`);
  const agentId = randomUUID();
  await bots.mark(bot.id, { homeCreation: { agentId, state: "creating", at: new Date().toISOString() } });
  try {
    const agent = await paseo.agents.create({
      agentId,
      idempotencyKey: `botwise-home:${bot.id}:${agentId}`,
      config: chatConfig(bot),
      cwd: bot.cwd,
      title: `${bot.name} · Home Chat`,
      background: true,
      metadata: { [BOT_METADATA_KEY]: { botId: bot.id, home: true } },
      ...(prompt?.trim() ? { prompt: prompt.trim() } : {}),
    });
    if (agent.id !== agentId) throw new Error("Home Chat creation returned a different identity; inspect the reserved agent before repeating.");
    await bots.mark(bot.id, { homeChatId: agent.id, homeCreation: null });
    return agent.id;
  } catch (error) {
    await bots.mark(bot.id, { homeCreation: { agentId, state: "unknown", at: new Date().toISOString() } });
    throw error;
  }
}

export function registerHomeRpcs(server: PluginServerContext, services: Services): void {
  const handle = withConnection(server, services.connect);
  handle(homeHandoffAcknowledgeRpc, async ({ botId, agentId, at, note }) => {
    await (await services.getStore()).acknowledgeHomeHandoff(botId, agentId, at, note);
    return { ok: true as const };
  });

  handle(schedulerPingRpc, async () => ({ ok: true as const }));

  handle(homeRpc, async ({ botId }, context) => {
    const { paseo } = context;
    const { bots, items, automations } = await services.getStores();
    const bot = await bots.get(botId);
    const [list, autos, suggestions] = await Promise.all([items.list(botId), automations.list(botId), automations.suggestions(botId)]);
    let conversations: Awaited<ReturnType<typeof collectConversations>>["byBot"] extends Map<string, infer C> ? C : never = [];
    let conversationsError: string | null = null;
    try {
      conversations = (await collectConversations((options) => paseo.agents.list(options), MAX_SCANNED_AGENTS)).byBot.get(botId) ?? [];
    } catch (error) {
      conversationsError = error instanceof Error ? error.message : String(error);
    }
    const now = new Date();
    const supported = backgroundSupported(bot);
    return {
      bot,
      items: list,
      stale: [...ItemStore.stale(list, bot.itemsStaleDays)],
      conversations,
      conversationsError,
      automations: autos.filter(row => ownerContext(context) || (!row.watch && !row.runs.some(run => run.observation))).map((automation) => automationView(automation, now, autos)),
      suggestions,
      upNext: {
        lookAround: { supported, next: bot.enabled ? (nextLookAround(bot, now)?.toISOString() ?? null) : null, last: bot.lastLookAt, running: services.scheduler.isRunning(`look:${botId}`) },
        tidyUp: { supported: true, next: bot.enabled ? (nextTidy(bot, now)?.toISOString() ?? null) : null, last: bot.lastTidyAt },
      },
      followUps: (await new FollowUpLedger(bots).list(botId)).slice(0, 5),
    };
  });

  handle(patchBotRpc, async ({ botId, patch, expectedUpdatedAt },context) => {
    if (patch.connectors && (!ownerContext(context) || !expectedUpdatedAt)) throw new Error("Reload connector settings in an owner session before saving.");
    return { bot: await (await services.getStores()).bots.patch(botId, patch, new Date(), expectedUpdatedAt) };
  });

  handle(itemShowRpc, async ({ botId, item }) => ({ item: await (await services.getStores()).items.get(botId, item) }));

  handle(itemAnswerRpc, async ({ botId, item: number, questionId, answer }, { paseo }) => {
    const { bots, items } = await services.getStores();
    const before = await items.get(botId, number);
    const question = questionId ? before.questions.find((candidate) => candidate.id === questionId) : null;
    const item = await items.answer(botId, number, questionId, answer);
    const bot = await bots.get(botId);
    const chatId = item.chatId ?? bot.homeChatId;
    const delivered = chatId ? await services.deliver(paseo, chatId, answerMessage(item.number, item.title, question?.text ?? null, answer.trim())) : false;
    return { item, delivered };
  });

  handle(itemStatusRpc, async ({ botId, item, status, note, evidence }) => {
    const { items } = await services.getStores();
    const input = status === "waiting" ? { status, wait: note ?? "Set by you" } : status === "canceled" ? { status, reason: note ?? "Canceled by you" } : { status, comment: note };
    return { item: await items.set(botId, item, { ...input, evidence }, "owner") };
  });
  handle(workerInspectRpc, async ({ botId, item, attempt }, { paseo }) => {
    const stores = await services.getStores();
    await new WorkerStore(stores.bots, stores.items).reconcile(paseo, botId, item, attempt);
    return { item: await stores.items.get(botId, item) };
  });
  handle(workerAcknowledgeRpc, async ({ botId, item, attempt, expected, note }) => {
    const stores = await services.getStores();
    await new WorkerStore(stores.bots, stores.items).acknowledge(botId, item, attempt, revisionOf(expected), note);
    return { acknowledged: true as const };
  });

  handle(automationSaveRpc, async ({ botId, id, ...input }, context) => {
    const { paseo } = context;
    const { automations, bots } = await services.getStores();
    const bot = await bots.get(botId);
    const saved = id ? (await automations.list(botId)).find(row => row.id === id) : undefined;
    if (input.watch || saved?.watch) {
      if (!ownerContext(context)) throw new Error("Watched schedules require a verified owner session.");
      const target = input.watch?.workflow;
      if (target) {
        const definition = (await new PipelineStore(bots).listDefinitions()).find(row => row.id === target.id && row.revision === target.revision);
        if (!definition) throw new Error("Review the updated workflow before saving.");
        specialist(definition);
        const snapshots = await freezePipelineBots(bots, paseo, definition);
        if (snapshots[0].provider !== "claude") throw new Error("Choose a Claude specialist.");
        target.snapshot = fingerprint(snapshots);
      }
    }
    if (input.folder != null) await resolveFolder(bot.cwd, input.folder);
    if (input.runtime) await validateBot(paseo, { ...input.runtime, name: input.name, purpose: "", cwd: bot.cwd, enabled: true });
    const automation = id ? await automations.update(botId, id, input) : await automations.create(botId, input);
    return { automation: automationView(automation, new Date(), await automations.list(botId)) };
  });
  handle(automationRunAcknowledgeRpc, async ({ botId, id, at, expected, note }, context) => {
    if (!ownerContext(context) && (await (await services.getStores()).automations.list(botId)).some(row => row.id === id && (row.watch || row.runs.some(run => run.observation)))) throw new Error("Watched runs require a verified owner.");
    await (await services.getStores()).automations.acknowledge(botId, id, at, expected, note);
    return { ok: true as const };
  });

  handle(automationActionRpc, async ({ botId, id, action }, context) => {
    const { paseo } = context;
    const { bots, automations } = await services.getStores();
    const watched = (await automations.list(botId)).find(row => row.id === id && row.watch);
    if (watched?.watch) {
      if (!ownerContext(context)) throw new Error("Watched schedules require a verified owner session.");
      if (action === "resume") {
        if (!services.probeWatch) throw new Error("GitHub probe unavailable.");
        const probe = await services.probeWatch(await bots.get(botId), watched.watch);
        await automations.resumeChecked(botId, id, JSON.stringify(watched), probe);
        return { ok: true as const };
      }
    }
    if (action === "delete") { await automations.remove(botId, id); await services.automationDeleted?.(botId, id); }
    else if (action === "pause" || action === "resume") await automations.update(botId, id, { active: action === "resume" });
    else {
      const automation = (await automations.list(botId)).find((candidate) => candidate.id === id);
      if (!automation) throw new Error("That automation no longer exists.");
      const bot = await bots.get(botId);
      if (!bot.enabled) throw new Error(`${bot.name} is paused. Resume it to run automations.`);
      if (!(await services.runAutomationNow(paseo, bot, automation))) throw new Error(`${automation.name} is already running.`);
    }
    return { ok: true as const };
  });

  handle(suggestionActionRpc, async ({ botId, id, action }, { paseo }) => {
    const { bots, automations } = await services.getStores();
    const bot = await bots.get(botId);
    if (action === "start" && !bot.enabled) throw new Error(`${bot.name} is paused. Resume it to start this.`);
    const suggestion = await automations.dismiss(botId, id);
    if (!suggestion) throw new Error("That suggestion is gone.");
    if (action === "dismiss") return { agentId: null };
    return { agentId: await ensureHomeChat(services, paseo, bot, suggestion.ask) };
  });

  handle(lookNowRpc, async ({ botId }, { paseo }) => {
    const { bots, automations, items } = await services.getStores();
    const bot = await bots.get(botId);
    if (!bot.enabled) throw new Error(`${bot.name} is paused.`);
    const open = (await items.list(botId)).filter((item) => isOpen(item.status));
    if (!backgroundSupported(bot)) throw new Error(`Look around needs Claude Code; ${bot.name} runs on ${bot.provider}.`);
    if (services.scheduler.backgroundBusy()) throw new Error("Two bots are already running in the background. Try again in a few minutes.");
    if (!services.scheduler.start(`look:${botId}`, () => lookAround(paseo, bots, automations, bot, new Date(), open))) throw new Error(`${bot.name} is already looking around.`);
    return { ok: true as const };
  });

  handle(memoryHistoryRpc, async ({ botId }) => ({ rows: (await (await services.getStores()).bots.memoryHistory(botId)).map(({ before: _before, ...row }) => row) }));

  handle(memoryEditRpc, async (input) => {
    const { bots } = await services.getStores();
    if (input.action === "add") await bots.appendMemory(input.botId, input.fact, new Date(), "you");
    else if (input.action === "forget") {
      const removed = await bots.forgetMemory(input.botId, input.fact, { by: "owner", source: null });
      if (removed === 0) throw new Error("No line in memory states that.");
    } else await bots.undoMemory(input.botId, input.rowId);
    return { ok: true as const };
  });

  handle(homeChatRpc, async ({ botId, prompt }, { paseo }) => {
    const { bots } = await services.getStores();
    return { agentId: await ensureHomeChat(services, paseo, await bots.get(botId), prompt) };
  });

  // A bot made from a template: its purpose, its skills in skills/, and its schedules as paused
  // automations.
  handle(createFromTemplateRpc, async ({ templateId, ...input }, { paseo }) => {
    const template = TEMPLATES.find((candidate) => candidate.id === templateId);
    if (!template) throw new Error("That template no longer exists.");
    await validateBot(paseo, { ...input, purpose: template.line, enabled: true });
    const { bots, automations } = await services.getStores();
    const soul = [`# ${input.name}`, "", template.line, "", "## How I work", "", `- Watches: ${template.watches}`, `- Does: ${template.does}`, `- Reports: ${template.reports}`, ...(template.skills.length ? ["", `Use these skills from skills/: ${template.skills.join(", ")}.`] : [])].join("\n");
    const bot = await bots.save({ name: input.name, purpose: template.line, provider: input.provider, model: input.model, modeId: input.modeId, thinkingOptionId: input.thinkingOptionId, providerOptions: input.providerOptions, delegationNote: input.delegationNote, cwd: input.cwd, enabled: true, avatar: input.avatar, soul, templateId });
    for (const skill of template.skills) {
      const text = TEMPLATE_SKILLS[skill];
      if (!text) continue;
      const dir = join(bots.dir(bot.id), "skills", skill);
      await mkdir(dir, { recursive: true });
      await bots.writeAtomic(join(dir, "SKILL.md"), text);
    }
    for (const schedule of template.schedules) {
      await automations.create(bot.id, { name: schedule.what, prompt: schedule.prompt, schedule: scheduleFromCron(schedule.cron), runIn: "home", active: false });
    }
    return { bot };
  });
}
