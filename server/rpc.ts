import { stat } from "node:fs/promises";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { archiveChatRpc, attentionSubscription, chatsSubscription, BOT_METADATA_KEY, type BotAttention, type BotChat, botsOnlyRpc, type BotInput, fileHistoryRpc, fileVersionRpc, getBotRpc, listBotsRpc, listProvidersRpc, MAX_SCANNED_AGENTS, removeBotRpc, respondPermissionRpc, saveBotRpc, saveFileRpc, startChatRpc, type Bot } from "../shared/bots";
import { type Automation, isOpen } from "../shared/items";
import type { ItemStore } from "./items";
import { AttentionFeed, attentionFromConversations, recentChats, selectChats } from "./attention";
import { collectConversations } from "./conversations";
import { boundBotId } from "./hooks";
import { respondToRequest } from "./permissions";
import { providerOptions, runtimeConfig } from "./providers";
import { providerControlsRpc } from "../shared/bots";
import type { BotStore } from "./store";
import type { Scheduler } from "./scheduler";
import type { Stores } from "./tools";
import { memoryContextRpc, acknowledgeResultRpc } from "../shared/bots";
import { memoriseStatus } from "./memorise-status";
import { deleteBot } from "./bot-cleanup";

type PaseoApi = PluginHandlerContext["paseo"];

async function conversations(paseo: PaseoApi) {
  return collectConversations((options) => paseo.agents.list(options), MAX_SCANNED_AGENTS);
}

// Provider discovery is lazy: right after the daemon starts, the snapshot still reports providers as
// loading. Waiting for it keeps a fresh daemon from rejecting a provider that is installed.
async function readyProviders(paseo: PaseoApi) {
  return providerOptions(await paseo.providers.waitForReady());
}

export async function validateBot(paseo: PaseoApi, input: BotInput): Promise<void> {
  if (input.cwd?.trim()) {
    const folder = await stat(input.cwd).catch(() => null);
    if (!folder?.isDirectory()) throw new Error(`Folder ${input.cwd} does not exist on this computer.`);
  }
  const options = await readyProviders(paseo);
  const provider = options.find((option) => option.id === input.provider);
  if (!provider) throw new Error(`Provider ${input.provider} is not available on this computer.`);
  if (!provider.supported) throw new Error(`${provider.label}: ${provider.note}`);
  if (!provider.models.some((model) => model.id === input.model)) throw new Error(`${provider.label} has no model ${input.model}.`);
  if (input.modeId && !provider.modes.some((mode) => mode.id === input.modeId)) throw new Error(`${provider.label} has no mode ${input.modeId}.`);
  if (input.thinkingOptionId && !provider.models.find((model) => model.id === input.model)?.thinkingOptions.some((option) => option.id === input.thinkingOptionId)) throw new Error("This model does not offer the selected thinking level.");
  if (input.providerOptions && Object.keys(input.providerOptions).length) {
    const result = await paseo.providers.listControls({ provider: `${input.provider}/${input.model}`, cwd: input.cwd || process.cwd(), modeId: input.modeId ?? undefined, thinkingOptionId: input.thinkingOptionId ?? undefined, providerOptions: input.providerOptions });
    if (result.error) throw new Error(result.error);
    for (const [key, value] of Object.entries(input.providerOptions)) {
      const control = result.controls?.find((candidate) => candidate.key === key);
      if (!control || (control.type === "toggle" ? typeof value !== "boolean" : !control.choices.some((choice) => choice.value === value))) throw new Error(`Provider option ${key} is not supported with this model and mode.`);
    }
  }
}

const ATTENTION_REFRESH_MS = 15_000;

// Bots that need the owner, for the sidebar. Polls only while a client is subscribed; lifecycle hooks call
// `refresh` so a new approval shows without waiting for the next poll.
// Items that need the owner, per bot, for the sidebar and the Bots list.
export async function itemNeeds(items: ItemStore, bots: readonly Bot[]) {
  const counts = new Map<string, { count: number; working: number; open: number; latest: string }>();
  await Promise.all(
    bots.map(async (bot) => {
      const list = await items.list(bot.id).catch(() => []);
      const asking = list.filter((item) => item.status === "needs_you");
      counts.set(bot.id, {
        count: asking.length,
        working: list.filter((item) => item.status === "working").length,
        open: list.filter((item) => isOpen(item.status)).length,
        latest: list.reduce((latest, item) => (item.updatedAt > latest ? item.updatedAt : latest), ""),
      });
    }),
  );
  return counts;
}

export function createAttentionFeed(server: PluginServerContext, getStores: () => Promise<Stores>, connect: (paseo: PaseoApi) => void = () => undefined) {
  // The daemon connection from the latest subscription or hook; every one of them is the same daemon.
  let paseo: PaseoApi | null = null;
  // One daemon scan feeds both feeds: the chats feed reads what the attention refresh just read.
  let lastChats: { chats: BotChat[]; total: number } = { chats: [], total: 0 };
  const feed = new AttentionFeed<BotAttention[]>(async () => {
    if (!paseo) return [];
    const stores = await getStores();
    const [bots, scan] = await Promise.all([stores.bots.list(), conversations(paseo)]);
    lastChats = recentChats(scan.byBot, bots, MAX_SCANNED_AGENTS);
    const attention = attentionFromConversations(scan.byBot, bots, await itemNeeds(stores.items, bots));
    void chatsFeed.refresh();
    return attention;
  });
  const chatsFeed = new AttentionFeed<{ chats: BotChat[]; total: number }>(async () => lastChats);
  let timer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;
  const ageTimers = new Set<ReturnType<typeof setInterval>>();
  const stopPolling = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  // The handler must not return a promise: the SDK closes a subscription when its handler's promise settles.
  server.handle(attentionSubscription, (_input, context) => {
    if (disposed || context.signal.aborted) return;
    paseo = context.paseo;
    connect(context.paseo);
    const stop = feed.subscribe((bots) => { if (!disposed && !context.signal.aborted) void context.push({ bots }); });
    timer ??= setInterval(() => void feed.refresh(), ATTENTION_REFRESH_MS);
    context.signal.addEventListener("abort", () => {
      void stop.then((unsubscribe) => unsubscribe());
      if (feed.size + chatsFeed.size <= 1) stopPolling();
    });
  });
  server.handle(chatsSubscription, (input, context) => {
    if (disposed || context.signal.aborted) return;
    paseo = context.paseo;
    connect(context.paseo);
    // A fresh scan, so a client that subscribes to chats alone never gets a stale or empty list.
    const stop = feed.refresh().then(() => disposed || context.signal.aborted ? () => {} : chatsFeed.subscribe((snapshot) => { if (!disposed && !context.signal.aborted) void context.push(selectChats(snapshot.chats, input)); }));
    const ageTimer = input.activity === "all" ? null : setInterval(() => { if (!disposed && !context.signal.aborted) void context.push(selectChats(lastChats.chats, input)); }, ATTENTION_REFRESH_MS);
    if (ageTimer) ageTimers.add(ageTimer);
    timer ??= setInterval(() => void feed.refresh(), ATTENTION_REFRESH_MS);
    context.signal.addEventListener("abort", () => {
      if (ageTimer) { clearInterval(ageTimer); ageTimers.delete(ageTimer); }
      void stop.then((unsubscribe) => unsubscribe());
      if (feed.size + chatsFeed.size <= 1) stopPolling();
    });
  });
  return {
    refresh(connection: PaseoApi): Promise<void> {
      paseo = connection;
      return feed.size + chatsFeed.size > 0 ? feed.refresh() : Promise.resolve();
    },
    dispose: () => { disposed = true; stopPolling(); for (const interval of ageTimers) clearInterval(interval); ageTimers.clear(); },
  };
}

// Everything the handlers share. `connect` hands the daemon connection to the scheduler from any call that has
// one; `afterAnswer` refreshes the sidebar feed, so an approval answered from Botwise leaves the list at once.
export type Services = {
  getStore: () => Promise<BotStore>;
  getStores: () => Promise<Stores>;
  scheduler: Scheduler;
  connect(paseo: PaseoApi): void;
  afterAnswer(paseo: PaseoApi): Promise<void>;
  // Sends the owner's text to a bot's chat; true when it was delivered.
  deliver(paseo: PaseoApi, agentId: string, text: string): Promise<boolean>;
  // False when a run of it is already going.
  runAutomationNow(paseo: PaseoApi, bot: Bot, automation: Automation): boolean;
};

// server.handle, passing each call's daemon connection to `connect` first (the scheduler needs one).
export function withConnection(server: PluginServerContext, connect: (paseo: PaseoApi) => void): PluginServerContext["handle"] {
  const raw = server.handle.bind(server) as (contract: unknown, handler: (input: unknown, context: { paseo: PaseoApi }) => unknown) => void;
  return ((contract: unknown, handler: (input: unknown, context: { paseo: PaseoApi }) => unknown) =>
    raw(contract, (input, context) => {
      connect(context.paseo);
      return handler(input, context);
    })) as PluginServerContext["handle"];
}

export function registerRpcs(server: PluginServerContext, services: Services): void {
  const { getStore, getStores } = services;
  const handle = withConnection(server, services.connect);
  handle(memoryContextRpc, async () => memoriseStatus((await getStore()).root));
  handle(acknowledgeResultRpc, async ({ botId, resultId, agentId }) => { await (await getStore()).acknowledgeResult(botId, resultId, agentId); return { ok: true as const }; });
  handle(providerControlsRpc, async (input, { paseo }) => {
    const result = await paseo.providers.listControls({ provider: `${input.provider}/${input.model}`, cwd: input.cwd, modeId: input.modeId ?? undefined, thinkingOptionId: input.thinkingOptionId ?? undefined });
    if (result.error) throw new Error(result.error);
    return { controls: (result.controls ?? []).map((control) => ({ key: control.key, label: control.label, type: control.type, choices: control.type === "select" ? control.choices : [] })) };
  });
  handle(listBotsRpc, async (_input, { paseo }) => {
    const stores = await getStores();
    const [bots, scan] = await Promise.all([stores.bots.list(), conversations(paseo)]);
    const needs = await itemNeeds(stores.items, bots);
    return {
      bots: bots.map((bot) => {
        const counts = needs.get(bot.id);
        return { bot, conversations: scan.byBot.get(bot.id) ?? [], items: { needsYou: counts?.count ?? 0, working: counts?.working ?? 0, open: counts?.open ?? 0, latest: counts?.latest || null } };
      }),
      scanTruncated: scan.truncated,
    };
  });

  handle(botsOnlyRpc, async () => ({ bots: await (await getStore()).list() }));

  handle(getBotRpc, async ({ botId }, { paseo }) => {
    const store = await getStore();
    const [bot, soul, memory] = await Promise.all([store.get(botId), store.readFile(botId, "soul"), store.readFile(botId, "memory")]);
    try {
      const scan = await conversations(paseo);
      return { bot, soul, memory, conversations: scan.byBot.get(botId) ?? [], conversationsError: null };
    } catch (error) {
      return { bot, soul, memory, conversations: [], conversationsError: error instanceof Error ? error.message : String(error) };
    }
  });

  handle(saveBotRpc, async (input, { paseo }) => {
    await validateBot(paseo, input);
    return { bot: await (await getStore()).save(input) };
  });

  handle(saveFileRpc, async ({ botId, file, text, revision }) => ({ revision: await (await getStore()).saveFile(botId, file, text, revision) }));

  handle(removeBotRpc, async ({ botId }, { paseo }) => deleteBot(paseo, await getStore(), botId));

  handle(listProvidersRpc, async (_input, { paseo }) => ({ providers: await readyProviders(paseo) }));

  handle(startChatRpc, async ({ botId, prompt }, { paseo }) => {
    const bot = await (await getStore()).get(botId);
    if (!bot.enabled) throw new Error(`${bot.name} is paused. Resume it to start a chat.`);
    const agent = await paseo.agents.create({
      config: runtimeConfig(bot),
      cwd: bot.cwd,
      metadata: { [BOT_METADATA_KEY]: { botId: bot.id } },
      ...(prompt?.trim() ? { prompt: prompt.trim() } : {}),
    });
    return { agentId: agent.id, workspaceId: agent.workspaceId };
  });

  handle(archiveChatRpc, async ({ agentId }, { paseo }) => {
    const handle = paseo.agents.ref(agentId);
    const current = await handle.refresh();
    if (!current || !boundBotId(current.agent.metadata)) throw new Error("That chat is not one of your bots' chats.");
    if (!current.agent.archivedAt) await handle.archive();
    void services.afterAnswer(paseo);
    return { ok: true as const };
  });

  handle(respondPermissionRpc, async ({ agentId, ...input }, { paseo }) => {
    await respondToRequest(paseo.agents.ref(agentId), input);
    console.log(`botwise: answered ${input.requestId} on ${agentId} (${input.behavior})`);
    void services.afterAnswer(paseo);
    return { ok: true as const };
  });

  handle(fileHistoryRpc, async ({ botId, file }) => ({ versions: await (await getStore()).history(botId, file) }));

  handle(fileVersionRpc, async ({ botId, file, id }) => ({ text: await (await getStore()).version(botId, file, id) }));

}
