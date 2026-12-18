import { defineAgentTool, type PluginHookAgent } from "@getpaseo/plugin/server";
import { z } from "zod";
import { BOT_METADATA_KEY } from "../shared/bots";
import { allAgents, allWorkspaces } from "./bot-cleanup";
import type { Connectors } from "./connectors/manager";
import type { Ask } from "./connectors/vault";
import { BUTTON_TEXT_MAX } from "./connectors/slack";
import { isAnswerable, summarizeRequest } from "./conversations";
import { boundBotId } from "./hooks";
import { ProposalStore } from "./proposals";
import { bound, safe, type Stores } from "./tools";
import { type Proposal, WORKSPACE_PROMPT_MAX } from "../shared/workflows";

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

type WorkspaceRequest = Extract<Proposal["change"], { kind: "workspace" }>;
const BRANCH = /^[A-Za-z0-9._/-]{1,100}$/;
const PENDING_REQUESTS = 3;
const REQUESTS_PER_DAY = 10;

// What the owner reads before approving: everything the new agent will act on, nothing left out.
export function workspaceRequestText(botName: string, change: WorkspaceRequest): string {
  const where = change.isolation === "worktree" ? `a new branch \`${change.branch}\`${change.base ? ` from \`${change.base}\`` : ""}` : "the project's own folder";
  return [`*${botName}* asks to start a workspace in *${change.projectName}* on ${where}.`, `*Title:* ${change.title}`, "*First prompt:*", change.prompt].join("\n");
}

export function workspaceButtons(botId: string, proposalId: string) {
  return [
    { label: "Approve", value: `ws:approve:${botId}:${proposalId}`, style: "primary" as const },
    { label: "Deny", value: `ws:deny:${botId}:${proposalId}`, style: "danger" as const },
  ];
}

export function requestWorkspaceTool(stores: Stores, connectors: Connectors) {
  return defineAgentTool({
    name: "bot_request_workspace",
    description: `Ask your owner to start a Paseo workspace in one of their projects, with an agent working on a first prompt. Only for a message from your owner. Nothing starts until the owner approves it in Slack or in Paseo; they see the whole prompt. Use bot_paseo_status for project names.`,
    input: z.object({
      ask: askInput,
      project: z.string().min(1).max(200).describe("The project's name or id, exactly as bot_paseo_status lists it"),
      isolation: z.enum(["worktree", "directory"]).default("worktree").describe("worktree: a new branch in its own folder (default). directory: the project's own folder, as it is"),
      branch: z.string().optional().describe("The new branch's name; required for worktree"),
      base: z.string().optional().describe("The branch to start from; the project's default when left out"),
      title: z.string().trim().min(1).max(80),
      prompt: z.string().trim().min(1).describe(`The agent's first prompt, at most ${WORKSPACE_PROMPT_MAX} characters`),
    }),
    execute: (input, context) =>
      safe(async ({ agent, paseo }) => {
        const { botId, thread, ask } = await askOf(connectors, agent, input.ask);
        if (!thread.startsWith("slack:")) throw new Error("Workspaces can only be requested from Slack.");
        if (!ask.fromOwner) throw new Error("Only the owner can request workspaces from Slack.");
        if (input.prompt.length > WORKSPACE_PROMPT_MAX) throw new Error(`Prompt too long to show in Slack; shorten it to ${WORKSPACE_PROMPT_MAX} characters.`);
        const projects = (await paseo.projects.list()).projects;
        const wanted = input.project.trim().toLowerCase();
        const matches = projects.filter((project) => project.projectId === input.project.trim() || project.projectDisplayName.toLowerCase() === wanted);
        if (matches.length !== 1) {
          const near = projects.filter((project) => project.projectDisplayName.toLowerCase().includes(wanted)).slice(0, 5).map((project) => project.projectDisplayName);
          throw new Error(`${matches.length ? "Several projects" : "No project"} named ${input.project}.${near.length ? ` Close matches: ${near.join(", ")}.` : ""} Ask the owner which one.`);
        }
        const project = matches[0]!;
        const branch = input.isolation === "worktree" ? input.branch?.trim() ?? "" : null;
        const base = input.isolation === "worktree" ? input.base?.trim() || null : null;
        for (const name of [branch, base]) if (name !== null && (!BRANCH.test(name) || name.includes(".."))) throw new Error(`${name ? `"${name}" is not a usable branch name` : "A worktree needs a branch name"}: letters, digits, . _ / - only, at most 100.`);
        const bot = await stores.bots.get(botId);
        const change: WorkspaceRequest = { kind: "workspace", projectId: project.projectId, projectName: project.projectDisplayName, isolation: input.isolation, branch, base, title: input.title, prompt: input.prompt, thread, requestedBy: ask.senderId };
        const text = workspaceRequestText(bot.name, change);
        if (text.length > BUTTON_TEXT_MAX) throw new Error(`The request is too long to show in Slack; shorten the prompt by ${text.length - BUTTON_TEXT_MAX} characters.`);
        const dayAgo = Date.now() - 86_400_000;
        const proposal = await new ProposalStore(stores.bots).create(botId, agent.id, `Workspace in ${project.projectDisplayName}: ${input.title}`, change, (rows) => {
          const requests = rows.filter((row) => row.change.kind === "workspace");
          if (requests.filter((row) => row.state === "pending").length >= PENDING_REQUESTS) throw new Error(`${PENDING_REQUESTS} workspace requests are already waiting for the owner.`);
          if (requests.filter((row) => Date.parse(row.createdAt) > dayAgo).length >= REQUESTS_PER_DAY) throw new Error(`${REQUESTS_PER_DAY} workspace requests were made today; ask again tomorrow.`);
        });
        try {
          await connectors.dmOwner(text, workspaceButtons(botId, proposal.id));
        } catch (error) {
          return `Posted to Paseo only: ${error instanceof Error ? error.message : String(error)}. The owner can approve it in Paseo's Changes to review.`;
        }
        return `Asked the owner to approve a workspace in ${project.projectDisplayName}, by direct message and in Paseo. Tell the person who asked with bot_reply; nothing starts until the owner approves.`;
      })(context),
  });
}

const OFFERED_MAX = 10;

// Sends the owner, by direct message, one message per waiting permission request in this bot's chats, with Allow and
// Deny buttons. Always a direct message, whatever the thread's delivery: a command line can hold private details.
export function offerApprovalsTool(connectors: Connectors) {
  return defineAgentTool({
    name: "bot_offer_approvals",
    description: "Send your owner, by direct message, Allow and Deny buttons for the permission requests waiting in your chats. Only for a message from your owner.",
    input: z.object({ ask: askInput }),
    execute: (input, context) =>
      safe(async ({ agent, paseo }) => {
        const { botId, thread, ask } = await askOf(connectors, agent, input.ask);
        if (!thread.startsWith("slack:")) throw new Error("Permission requests can only be answered from Slack.");
        if (!ask.fromOwner) throw new Error("Only the owner can answer permission requests.");
        const waiting = (await allAgents(paseo))
          .filter((chat) => !chat.archivedAt && boundBotId(chat.metadata) === botId)
          .flatMap((chat) => chat.pendingPermissions.map((request) => ({ chat, request })));
        const offered = waiting.filter(({ request }) => isAnswerable(request)).slice(0, OFFERED_MAX);
        for (const { chat, request } of offered) {
          const summary = summarizeRequest(request);
          const text = [`*${chat.title ?? chat.id}* asks: ${summary.title}`, ...(summary.detail ? [`\`\`\`${summary.detail}\`\`\``] : []), ...(summary.cwd ? [`in ${summary.cwd}`] : [])].join("\n");
          await connectors.dmOwner(text, [
            { label: "Allow", value: `perm:allow:${chat.id}:${request.id}`, style: "primary" },
            { label: "Deny", value: `perm:deny:${chat.id}:${request.id}`, style: "danger" },
          ]);
        }
        const rest = waiting.length - offered.length;
        if (!waiting.length) return "No permission requests are waiting.";
        return `Sent the owner ${offered.length} request${offered.length === 1 ? "" : "s"} to answer by direct message.${rest ? ` ${rest} more must be answered in Paseo.` : ""}`;
      })(context),
  });
}
