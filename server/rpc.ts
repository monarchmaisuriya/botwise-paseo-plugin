import { stat } from "node:fs/promises";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { attentionSubscription, BOT_METADATA_KEY, botsOnlyRpc, type BotInput, fileHistoryRpc, fileVersionRpc, getBotRpc, hubTriggerRpc, listBotsRpc, listProvidersRpc, MAX_SCANNED_AGENTS, removeBotRpc, respondPermissionRpc, saveBotRpc, saveFileRpc, startChatRpc, templatesRpc } from "../shared/bots";
import { AttentionFeed, attentionFromConversations } from "./attention";
import { collectConversations } from "./conversations";
import { hubTrigger } from "./hub";
import { respondToRequest } from "./permissions";
import { providerOptions } from "./providers";
import type { BotStore } from "./store";
import { TEMPLATES } from "./templates";

type PaseoApi = PluginHandlerContext["paseo"];

async function conversations(paseo: PaseoApi) {
  return collectConversations((options) => paseo.agents.list(options), MAX_SCANNED_AGENTS);
}

// Provider discovery is lazy: right after the daemon starts, the snapshot still reports providers as
// loading. Waiting for it keeps a fresh daemon from rejecting a provider that is installed.
async function readyProviders(paseo: PaseoApi) {
  return providerOptions(await paseo.providers.waitForReady());
}

async function validateBot(paseo: PaseoApi, input: BotInput): Promise<void> {
  const folder = await stat(input.cwd).catch(() => null);
  if (!folder?.isDirectory()) throw new Error(`Folder ${input.cwd} does not exist on this computer.`);
  const options = await readyProviders(paseo);
  const provider = options.find((option) => option.id === input.provider);
  if (!provider) throw new Error(`Provider ${input.provider} is not available on this computer.`);
  if (!provider.supported) throw new Error(`${provider.label}: ${provider.note}`);
  if (!provider.models.some((model) => model.id === input.model)) throw new Error(`${provider.label} has no model ${input.model}.`);
  if (input.modeId && !provider.modes.some((mode) => mode.id === input.modeId)) throw new Error(`${provider.label} has no mode ${input.modeId}.`);
}

const ATTENTION_REFRESH_MS = 15_000;

// Bots that need the owner, for the sidebar. Polls only while a client is subscribed; lifecycle hooks call
// `refresh` so a new approval shows without waiting for the next poll.
export function createAttentionFeed(server: PluginServerContext, getStore: () => Promise<BotStore>) {
  // The daemon connection from the latest subscription or hook; every one of them is the same daemon.
  let paseo: PaseoApi | null = null;
  const feed = new AttentionFeed(async () => {
    if (!paseo) return [];
    const [bots, scan] = await Promise.all([(await getStore()).list(), conversations(paseo)]);
    return attentionFromConversations(scan.byBot, bots);
  });
  let timer: ReturnType<typeof setInterval> | null = null;
  const stopPolling = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  // The handler must not return a promise: the SDK closes a subscription when its handler's promise settles.
  server.handle(attentionSubscription, (_input, context) => {
    paseo = context.paseo;
    const stop = feed.subscribe((bots) => void context.push({ bots }));
    timer ??= setInterval(() => void feed.refresh(), ATTENTION_REFRESH_MS);
    context.signal.addEventListener("abort", () => {
      void stop.then((unsubscribe) => unsubscribe());
      if (feed.size <= 1) stopPolling();
    });
  });
  return {
    refresh(connection: PaseoApi): Promise<void> {
      paseo = connection;
      return feed.size > 0 ? feed.refresh() : Promise.resolve();
    },
    dispose: stopPolling,
  };
}

// `afterAnswer` refreshes the sidebar feed, so an approval answered from Botwise leaves the list at once.
export function registerRpcs(server: PluginServerContext, getStore: () => Promise<BotStore>, afterAnswer: (paseo: PaseoApi) => Promise<void> = async () => undefined): void {
  server.handle(listBotsRpc, async (_input, { paseo }) => {
    const store = await getStore();
    const [bots, scan] = await Promise.all([store.list(), conversations(paseo)]);
    return { bots: bots.map((bot) => ({ bot, conversations: scan.byBot.get(bot.id) ?? [] })), scanTruncated: scan.truncated };
  });

  server.handle(botsOnlyRpc, async () => ({ bots: await (await getStore()).list() }));

  server.handle(getBotRpc, async ({ botId }, { paseo }) => {
    const store = await getStore();
    const [bot, soul, memory] = await Promise.all([store.get(botId), store.readFile(botId, "soul"), store.readFile(botId, "memory")]);
    try {
      const scan = await conversations(paseo);
      return { bot, soul, memory, conversations: scan.byBot.get(botId) ?? [], conversationsError: null };
    } catch (error) {
      return { bot, soul, memory, conversations: [], conversationsError: error instanceof Error ? error.message : String(error) };
    }
  });

  server.handle(saveBotRpc, async (input, { paseo }) => {
    await validateBot(paseo, input);
    return { bot: await (await getStore()).save(input) };
  });

  server.handle(saveFileRpc, async ({ botId, file, text, revision }) => ({ revision: await (await getStore()).saveFile(botId, file, text, revision) }));

  server.handle(removeBotRpc, async ({ botId }) => ({ trashedTo: await (await getStore()).remove(botId) }));

  server.handle(listProvidersRpc, async (_input, { paseo }) => ({ providers: await readyProviders(paseo) }));

  server.handle(startChatRpc, async ({ botId, prompt }, { paseo }) => {
    const bot = await (await getStore()).get(botId);
    if (!bot.enabled) throw new Error(`Bot ${bot.name} is turned off. Turn it on to start a chat.`);
    const agent = await paseo.agents.create({
      config: { provider: `${bot.provider}/${bot.model}`, ...(bot.modeId ? { modeId: bot.modeId } : {}) },
      cwd: bot.cwd,
      metadata: { [BOT_METADATA_KEY]: { botId: bot.id } },
      ...(prompt?.trim() ? { prompt: prompt.trim() } : {}),
    });
    return { agentId: agent.id, workspaceId: agent.workspaceId };
  });

  server.handle(respondPermissionRpc, async ({ agentId, ...input }, { paseo }) => {
    await respondToRequest(paseo.agents.ref(agentId), input);
    console.log(`botwise: answered ${input.requestId} on ${agentId} (${input.behavior})`);
    void afterAnswer(paseo);
    return { ok: true as const };
  });

  server.handle(fileHistoryRpc, async ({ botId, file }) => ({ versions: await (await getStore()).history(botId, file) }));

  server.handle(fileVersionRpc, async ({ botId, file, id }) => ({ text: await (await getStore()).version(botId, file, id) }));

  server.handle(templatesRpc, async () => ({ templates: [...TEMPLATES] }));

  server.handle(hubTriggerRpc, async ({ botId, source }) => hubTrigger(await (await getStore()).get(botId), source));
}
