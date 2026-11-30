import { type PluginWorkspaceRowBadgeItemProps, useAgent, useAgents } from "@getpaseo/plugin/client";
import { WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import { BOT_METADATA_KEY } from "../shared/bots";
import { useBotNames } from "./composer-picker";

function botIdOf(metadata: Readonly<Record<string, unknown>>): string | null {
  const value = metadata[BOT_METADATA_KEY];
  const botId = typeof value === "object" && value !== null ? (value as { botId?: unknown }).botId : undefined;
  return typeof botId === "string" ? botId : null;
}

// Names the bot working in a workspace on its sidebar row. Reads the app's agent cache, so it costs no request
// per row; bot names come from one shared query.
export function WorkspaceBotBadge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
  const refs = useAgents({ where: (agent) => agent.workspaceId === workspaceId && botIdOf(agent.metadata) !== null, orderBy: ["updatedAt", "desc"] });
  const botId = useAgent(refs[0] ?? "", (agent) => botIdOf(agent.metadata));
  const names = useBotNames();
  if (!botId) return null;
  const bot = names.data?.bots.find((candidate) => candidate.id === botId);
  if (!bot) return null;
  return <WorkspaceRowBadge icon="Bot" label={bot.name} accessibilityLabel={`Bot ${bot.name} works here`} />;
}
