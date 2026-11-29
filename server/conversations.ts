import type { PluginHandlerContext } from "@getpaseo/plugin/server";

type PaseoApi = PluginHandlerContext["paseo"];
import type { Conversation } from "../shared/bots";
import { boundBotId } from "./hooks";

type AgentList = PaseoApi["agents"]["list"];
type ListResult = Awaited<ReturnType<AgentList>>;
type Agent = ListResult["entries"][number]["agent"];
type ListOptions = { page: { limit: number; cursor?: string }; filter: { includeArchived: boolean; includeBackground: boolean }; sort: Array<{ key: "updated_at"; direction: "desc" }> };

export function toConversation(agent: Agent): Conversation {
  const archived = Boolean(agent.archivedAt);
  const needsYou = archived ? null : agent.pendingPermissions.length > 0 ? "permission" : agent.status === "error" ? "error" : null;
  return {
    agentId: agent.id,
    workspaceId: agent.workspaceId ?? null,
    title: agent.title,
    status: agent.status,
    needsYou,
    archived,
    updatedAt: agent.updatedAt,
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
