import type { PluginHandlerContext } from "@getpaseo/plugin/server";

type PaseoApi = PluginHandlerContext["paseo"];
import { BOT_METADATA_KEY, type Conversation, MAX_DETAIL_CHARS, MAX_REQUESTS_SHOWN, type PermissionSummary } from "../shared/bots";
import { ownerStarted } from "./approvals";
import { binding, boundBotId } from "./hooks";
import { isOwnBookkeeping, paseoToolName, toolIdentity } from "./tools";

type AgentList = PaseoApi["agents"]["list"];
type ListResult = Awaited<ReturnType<AgentList>>;
type Agent = ListResult["entries"][number]["agent"];
type ListOptions = { page: { limit: number; cursor?: string }; filter: { includeArchived: boolean; includeBackground: boolean }; sort: Array<{ key: "updated_at"; direction: "desc" }> };

type Request = Agent["pendingPermissions"][number];

function clip(text: string | undefined | null): string | null {
  const value = text?.trim();
  if (!value) return null;
  return value.length > MAX_DETAIL_CHARS ? `${value.slice(0, MAX_DETAIL_CHARS - 1)}…` : value;
}

// Botwise's own memory tool, as providers name it (claude: "mcp__paseo__bot_remember").
function rememberedNote(request: Request): string | null {
  if (paseoToolName(request) !== "bot_remember") return null;
  if (!request.input || Object.keys(request.input).some((key) => key !== "note")) return null;
  const note = request.input?.note;
  return typeof note === "string" ? note : null;
}

function shownText(request: Request): string | null {
  const detail = request.detail;
  return rememberedNote(request) ?? (detail?.type === "shell" ? detail.command : detail?.type === "fetch" ? detail.url : detail?.type === "search" ? detail.query : null);
}

// A request can be answered from a card only when the card shows all of what it approves: a tool call whose
// whole command, URL, query or memory note fits, with no file change (a diff the card does not show). Questions, plans and
// mode switches need the chat. The respond RPC applies the same rule, so a client cannot widen it.
export function isAnswerable(request: Request): boolean {
  if (request.kind !== "tool") return false;
  if (toolIdentity(request)?.tool === "bot_remember") {
    const note = rememberedNote(request)?.trim();
    return Boolean(note && note.length <= MAX_DETAIL_CHARS && (!request.detail || request.detail.type === "unknown"));
  }
  // The bot's own bookkeeping touches only its items and listings; nothing outside the bot to show.
  if (isOwnBookkeeping(request)) return true;
  const what = shownText(request)?.trim();
  return what != null && what.length > 0 && what.length <= MAX_DETAIL_CHARS;
}

// What a card shows for one request: the command or file it touches when the provider says, else its description.
export function summarizeRequest(request: Request): PermissionSummary {
  const detail = request.detail;
  const what = shownText(request) ?? (detail && "filePath" in detail ? detail.filePath : request.description);
  return {
    id: request.id,
    kind: request.kind,
    title: rememberedNote(request) !== null ? "Save to memory" : (clip(request.title) ?? request.name),
    detail: clip(what),
    actions: (request.actions ?? []).map(({ id, label, behavior }) => ({ id, label, behavior })),
    answerable: isAnswerable(request),
    rememberable: isAnswerable(request) && detail?.type === "shell" && Boolean(detail.command?.trim()),
    cwd: detail?.type === "shell" ? (detail.cwd ?? null) : null,
  };
}

// What the agent waits on after its turn: the daemon's count, else (older daemons) its running background work.
function waitingOn(agent: Agent): number {
  return agent.waitingOn ?? agent.backgroundWork?.runningCount ?? agent.backgroundWork?.count ?? 0;
}

export function automationOf(metadata: Agent["metadata"]): string | null {
  const value = metadata?.[BOT_METADATA_KEY];
  const automation = value && typeof value === "object" && !Array.isArray(value) ? Reflect.get(value, "automation") : undefined;
  return typeof automation === "string" ? automation : null;
}

export function toConversation(agent: Agent): Conversation {
  const archived = Boolean(agent.archivedAt);
  const needsYou = archived ? null : agent.pendingPermissions.length > 0 || agent.attentionReason === "permission" ? "permission" : agent.requiresAttention === undefined ? agent.status === "error" ? "error" : null : agent.requiresAttention && agent.attentionReason === "error" ? "error" : null;
  return {
    agentId: agent.id,
    workspaceId: agent.workspaceId ?? null,
    title: agent.title,
    status: agent.status,
    needsYou,
    requiresAttention: agent.requiresAttention,
    attentionReason: agent.attentionReason,
    archived,
    updatedAt: agent.updatedAt,
    source: binding(agent.metadata)?.source === "env" ? "env" : "app",
    provider: agent.provider ?? "",
    model: agent.model ?? null,
    // A request is rememberable only in a chat the owner started, and shows the folder the rule would be saved for.
    requests: archived ? [] : agent.pendingPermissions.slice(0, MAX_REQUESTS_SHOWN).map(summarizeRequest).map((summary) => ({ ...summary, rememberable: summary.rememberable && ownerStarted(binding(agent.metadata) ?? { source: "" }, agent.metadata), cwd: summary.cwd ?? agent.cwd ?? null })),
    lastError: needsYou === "error" ? clip(agent.lastError) : null,
    waitingOn: archived ? 0 : waitingOn(agent),
    automationId: automationOf(agent.metadata),
    background: agent.background === true,
  };
}

// Agent listing filters by labels, not metadata, and a Hub-created agent can only carry the binding
// in metadata, so this scans the newest agents and groups them here. Archived and background agents
// are included because Hub archives finished runs by default and can run them in the background.
export async function collectConversations(list: (options: ListOptions) => Promise<ListResult>, maxAgents: number, pageSize = 200) {
  const byBot = new Map<string, Conversation[]>();
  let cursor: string | undefined;
  let scanned = 0;
  let truncated = false;
  for (;;) {
    const page = await list({ page: { limit: pageSize, cursor }, filter: { includeArchived: true, includeBackground: true }, sort: [{ key: "updated_at", direction: "desc" }] });
    for (const { agent } of page.entries) {
      const botId = boundBotId(agent.metadata);
      if (!botId) continue;
      byBot.set(botId, [...(byBot.get(botId) ?? []), toConversation(agent)]);
    }
    scanned += page.entries.length;
    if (!page.pageInfo.hasMore || !page.pageInfo.nextCursor) break;
    if (scanned >= maxAgents) {
      truncated = true;
      break;
    }
    cursor = page.pageInfo.nextCursor;
  }
  for (const conversations of byBot.values()) conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { byBot, truncated };
}
