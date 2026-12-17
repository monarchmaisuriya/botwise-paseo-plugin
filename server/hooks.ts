import { type PluginHookAgent, type PluginHookResult, type PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { BINDING_SOURCES, BOT_ENV, BOT_METADATA_KEY, type BindingSource, botIdSchema, isSupportedProvider, SUPPORTED_PROVIDERS } from "../shared/bots";
import { backgroundInstructions, composeInstructions } from "./prompt";
import { BotNotFoundError, type BotStore, fileLimitProblem } from "./store";

export type OpenRequest = PluginSessionOpenRequest;
type JsonValue = PluginHookAgent["metadata"][string];
type CreateRequest = { config: unknown; env?: Record<string, string>; metadata?: Record<string, JsonValue>; workspaceId: string | null };
type Log = (line: string) => void;

// Whether a bot chat was started by a Botwise connector: its binding carries the thread it answers in.
export function connectorThread(metadata: Readonly<Record<string, JsonValue>> | undefined): string | null {
  const value = metadata?.[BOT_METADATA_KEY];
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const thread = (value as Record<string, JsonValue>).thread;
  return typeof thread === "string" ? thread : null;
}

export function binding(metadata: Readonly<Record<string, JsonValue>> | undefined): { botId: string; source: BindingSource } | null {
  const value = metadata?.[BOT_METADATA_KEY];
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { botId, source } = value as Record<string, JsonValue>;
  if (typeof botId !== "string") return null;
  // An unknown source reads as the least trusted one that still knows its bot.
  if (source === undefined || source === "app") return { botId, source: "app" };
  return { botId, source: (BINDING_SOURCES as readonly JsonValue[]).includes(source) ? (source as BindingSource) : "env" };
}

export function boundBotId(metadata: Readonly<Record<string, JsonValue>> | undefined): string | null {
  return binding(metadata)?.botId ?? null;
}

function providerOf(config: unknown): string {
  const provider = typeof config === "object" && config !== null ? Reflect.get(config, "provider") : undefined;
  return typeof provider === "string" ? provider : "";
}

async function requireEnabledBot(store: BotStore, botId: string, source: string) {
  if (!botIdSchema.safeParse(botId).success) throw new Error(`${source} names bot ${botId}, which does not exist on this computer.`);
  const bot = await store.get(botId).catch((error: unknown) => {
    if (error instanceof BotNotFoundError) throw new Error(`${source} names bot ${botId}, which does not exist on this computer.`);
    throw error;
  });
  if (!bot.enabled) throw new Error(`Bot ${bot.name} is paused. Resume it in Bots to start new conversations with it.`);
  return bot;
}

// Binds a new agent to a bot from the launch environment, which is the only binding a Hub trigger can
// express (Hub forwards run.env, not labels or metadata). Agents with no binding pass through untouched.
export async function bindOnCreate(store: BotStore, request: CreateRequest, log: Log): Promise<PluginHookResult<"agent.create.before">> {
  const fromEnv = request.env?.[BOT_ENV];
  const fromMetadata = boundBotId(request.metadata);
  if (!fromEnv && !fromMetadata) return undefined;
  if (fromEnv && fromMetadata && fromEnv !== fromMetadata) throw new Error(`${BOT_ENV} names ${fromEnv} but the agent is bound to ${fromMetadata}.`);
  const botId = fromMetadata ?? fromEnv!;
  const bot = await requireEnabledBot(store, botId, fromMetadata ? "The agent's metadata" : BOT_ENV);
  const provider = providerOf(request.config);
  if (!isSupportedProvider(provider)) {
    throw new Error(`Bot ${bot.name} cannot run on ${provider || "an unnamed provider"}: that provider is not known to receive bot instructions. Use ${SUPPORTED_PROVIDERS.join(", ").replace(/, (?=[^,]*$)/, " or ")}.`);
  }
  if (fromMetadata) return undefined;
  log(`botwise: bound new agent to ${botId} via ${BOT_ENV}`);
  return { ...request, config: request.config as never, metadata: { ...request.metadata, [BOT_METADATA_KEY]: { botId, source: "env" } } };
}

// Runs on every agent open on the daemon, so it returns before any file access for unbound agents.
// A turned-off bot keeps instructing its existing conversations: turning off only blocks new ones.
// Conversations started from outside (PASEO_BOT, such as Hub reading Slack or GitHub text) get no
// memory tool, so other people's text cannot write what every later conversation reads.
export type ToolsFor = (source: BindingSource, agentId: string, connector: boolean) => OpenRequest["tools"];
// The bot's MCP servers for this session (empty for sources that may not reach other services).
export type McpFor = (botId: string, source: BindingSource, metadata: OpenRequest["metadata"]) => Promise<OpenRequest["mcpServers"]>;

// Botwise's tools that provider tool policy blocked at the latest open, per provider: sorted names, replaced on each
// open that reports capabilities. Kept in memory for the settings screen; a daemon restart starts it empty.
export class ToolPolicyNotes {
  private readonly byProvider = new Map<string, string[]>();
  record(provider: string, own: readonly string[], disabled: readonly string[]): void {
    const blocked = [...new Set(disabled)].filter((name) => own.includes(name)).sort();
    if (blocked.length) this.byProvider.set(provider, blocked);
    else this.byProvider.delete(provider);
  }
  list(): { provider: string; tools: string[] }[] {
    return [...this.byProvider].map(([provider, tools]) => ({ provider, tools })).sort((a, b) => a.provider.localeCompare(b.provider));
  }
}

// What each kind of bot agent is told and given. Workers do code work under a bot but are not the bot: they get
// nothing. Look-around and tidy-up runs carry their own task in their first message.
export async function instructOnOpen(store: BotStore, request: OpenRequest, log: Log, toolsFor: ToolsFor, mcpFor: McpFor = async () => ({})): Promise<PluginHookResult<"agent.open.before">> {
  if (request.purpose !== "interactive") return undefined;
  const bound = binding(request.metadata);
  if (!bound) return undefined;
  const { botId } = bound;
  if (!botIdSchema.safeParse(botId).success) {
    log(`botwise: agent ${request.agentId} has malformed bot binding ${botId}; opening without bot instructions`);
    return undefined;
  }
  const bot = await store.get(botId).catch((error: unknown) => {
    if (error instanceof BotNotFoundError) return null;
    throw error;
  });
  if (!bot) {
    log(`botwise: agent ${request.agentId} is bound to ${botId}, which no longer exists; opening without bot instructions`);
    return undefined;
  }
  const useMemory = bot.memoryEnabled && (bound.source === "app" || bound.source === "env" || bound.source === "look");
  const [soul, memory] = await Promise.all([store.readFile(botId, "soul"), useMemory ? store.readFile(botId, "memory") : Promise.resolve({ text: "", revision: "" })]);
  for (const [kind, file] of [["soul", soul], ["memory", memory]] as const) {
    const problem = fileLimitProblem(bot.name, kind, file.text);
    if (problem) throw new Error(problem);
  }
  const connector = bound.source === "env" && connectorThread(request.metadata) !== null;
  // What this session can take. A host that predates capabilities sends none: everything, as before.
  const capabilities = request.capabilities as OpenRequest["capabilities"] | undefined;
  const blocked = new Set(capabilities?.disabledTools ?? []);
  const offered = toolsFor(bound.source, request.agentId, connector).filter((tool) => bot.memoryEnabled || !["bot_remember", "bot_forget", "bot_memory_topic", "bot_search_chats"].includes(tool.name));
  const tools = capabilities?.tools === false ? [] : offered.filter((tool) => !blocked.has(tool.name));
  const given = new Set(tools.map((tool) => tool.name));
  const has = (name: string) => given.has(name);
  const instructions = capabilities?.appendSystemPrompt === false ? null : bound.source === "app" || bound.source === "env" ? composeInstructions(bot, soul.text, memory.text, bound.source, connector, has) : backgroundInstructions(bot, soul.text, memory.text, bound.source, has);
  // The bot's servers never replace one the provider or another plugin already set under the same name.
  const servers = capabilities?.mcpServers === false ? {} : await mcpFor(botId, bound.source, request.metadata);
  const taken = Object.keys(servers).filter((name) => name in (request.mcpServers ?? {}));
  if (taken.length) log(`botwise: ${bot.name}'s MCP servers ${taken.join(", ")} not added to ${request.agentId}: the session already has servers with those names`);
  const added = Object.fromEntries(Object.entries(servers).filter(([name]) => !taken.includes(name)));
  return {
    ...request,
    appendSystemPrompt: instructions ? [...(request.appendSystemPrompt ?? []), instructions] : request.appendSystemPrompt,
    tools: [...request.tools, ...tools],
    mcpServers: { ...(request.mcpServers ?? {}), ...added },
  };
}
