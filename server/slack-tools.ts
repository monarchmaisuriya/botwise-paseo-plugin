import { defineAgentTool, type PluginHookAgent } from "@getpaseo/plugin/server";
import { z } from "zod";
import { BOT_METADATA_KEY } from "../shared/bots";
import { allAgents, allWorkspaces } from "./bot-cleanup";
import type { Connectors } from "./connectors/manager";
import type { Ask } from "./connectors/vault";
import { boundBotId } from "./hooks";
import { bound, safe, type Stores } from "./tools";

// Tools for chats started from Slack, GitHub or Jira that act on Paseo itself. Each takes the ask it answers, read
// from Botwise's own record, so who asked and where the answer goes never come from the model.

const askInput = z.string().uuid().describe("The ask id from the header of the message you are answering");

export async function askOf(connectors: Connectors, agent: PluginHookAgent, askId: string): Promise<{ botId: string; thread: string; ask: Ask }> {
  const { botId } = bound(agent);
  const value = agent.metadata[BOT_METADATA_KEY] as { thread?: unknown } | undefined;
  const thread = typeof value?.thread === "string" ? value.thread : null;
  if (!thread) throw new Error("This chat did not come from Slack, GitHub or Jira.");
  return { botId, thread, ask: await connectors.askFor(thread, askId, agent.id) };
}

// A private answer may name local folders and work titles; a public one only names projects and workspaces.
export function isPrivate(thread: string, ask: Ask): boolean {
  return ask.delivery === "dm" || thread.endsWith(":dm");
}

export function statusTool(stores: Stores, connectors: Connectors) {
  return defineAgentTool({
    name: "bot_paseo_status",
    description: "Read Paseo for the person who asked: the projects on this computer, your open workspaces, or what needs your owner. In a public answer, folder paths and titles are left out.",
    input: z.object({ ask: askInput, what: z.enum(["projects", "workspaces", "needs-you"]) }),
    execute: (input, context) =>
      safe(async ({ agent, paseo }) => {
        const { botId, thread, ask } = await askOf(connectors, agent, input.ask);
        const detailed = isPrivate(thread, ask);
        if (input.what === "projects") {
          const projects = (await paseo.projects.list()).projects.slice(0, 50);
          if (!projects.length) return "No projects in Paseo.";
          return projects.map((project) => `- ${project.projectDisplayName}${detailed ? ` — ${project.projectRootPath}` : ""}`).join("\n");
        }
        if (input.what === "workspaces") {
          const [workspaces, agents] = await Promise.all([allWorkspaces(paseo), allAgents(paseo)]);
          const mine = workspaces.filter((workspace) => {
            if (workspace.archivingAt) return false;
            const metadata = workspace.metadata?.[BOT_METADATA_KEY];
            const tagged = metadata !== null && typeof metadata === "object" && !Array.isArray(metadata) && metadata.botId === botId;
            return tagged || agents.some((agent) => agent.workspaceId === workspace.id && !agent.archivedAt && boundBotId(agent.metadata) === botId);
          }).slice(0, 30);
          if (!mine.length) return "You have no open workspaces.";
          return mine.map((workspace) => `- ${workspace.title || workspace.name} (${workspace.projectDisplayName}): ${workspace.status}${detailed && workspace.branch ? `, branch ${workspace.branch}` : ""}`).join("\n");
        }
        const [items, agents] = await Promise.all([stores.items.list(botId), allAgents(paseo)]);
        const waiting = items.filter((item) => item.status === "needs_you");
        const asking = agents.filter((agent) => !agent.archivedAt && boundBotId(agent.metadata) === botId && agent.pendingPermissions.length > 0);
        const requests = asking.reduce((sum, agent) => sum + agent.pendingPermissions.length, 0);
        const counts = `${waiting.length} item${waiting.length === 1 ? "" : "s"} need${waiting.length === 1 ? "s" : ""} your owner; ${requests} permission request${requests === 1 ? "" : "s"} waiting in ${asking.length} chat${asking.length === 1 ? "" : "s"}.`;
        if (!detailed) return `${counts} Details are only given in a private answer.`;
        return [counts, ...waiting.slice(0, 20).map((item) => `- #${item.number} ${item.title}`), ...asking.slice(0, 20).map((agent) => `- Chat "${agent.title ?? agent.id}" asks: ${agent.pendingPermissions.map((request) => request.title ?? request.name).join("; ")}`), ...(ask.fromOwner && requests ? ["To answer these from Slack, call bot_offer_approvals with this ask."] : [])].join("\n");
      })(context),
  });
}
