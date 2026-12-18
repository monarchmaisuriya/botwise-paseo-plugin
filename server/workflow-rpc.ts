import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { BOT_METADATA_KEY, type Bot } from "../shared/bots";
import { prepareDowngradeRpc, type Proposal, skillChangeRpc, skillPreviewRpc, skillsRpc, proposalsRpc, proposalActionRpc, delegationsRpc } from "../shared/workflows";
import { DelegationStore } from "./delegations";
import { withConnection, validateBot, type Services } from "./rpc";
import { SkillStore, previewSkill } from "./skills";
import { ProposalStore } from "./proposals";
import { workerConfig } from "./providers";

type Paseo = PluginHandlerContext["paseo"];

export function registerWorkflowRpcs(server: PluginServerContext, services: Services) {
  const handle = withConnection(server, services.connect);
  handle(delegationsRpc, async ({ botId }) => ({ tasks: await new DelegationStore(await services.getStore()).list(botId) }));
  handle(skillsRpc, async ({ botId }) => ({ skills: await new SkillStore(await services.getStore()).list(botId) }));
  handle(skillChangeRpc, async ({ botId, change }) => ({ skills: await new SkillStore(await services.getStore()).change(botId, change) }));
  handle(skillPreviewRpc, async ({ source }) => previewSkill(source));
  handle(proposalsRpc, async ({ botId }) => ({ proposals: await new ProposalStore(await services.getStore()).list(botId) }));
  handle(prepareDowngradeRpc, async () => {
    const bots = await services.getStore();
    const proposals = new ProposalStore(bots);
    let removed = 0;
    for (const bot of await bots.list()) removed += await proposals.removeWorkspaceRequests(bot.id);
    return { removed };
  });
  handle(proposalActionRpc, async ({ botId, id, action }, { paseo }) => ({ proposal: await decideProposal(services, paseo, botId, id, action) }));
}

// The one path that approves or rejects a proposed change, used by Paseo's review card and by Slack's buttons. The
// store's lock lets only the first decision apply; a later one gets the row back as it is.
export async function decideProposal(services: Services, paseo: Paseo, botId: string, id: string, action: "approve" | "reject"): Promise<Proposal> {
  const stores = await services.getStores();
  return new ProposalStore(stores.bots).decide(botId, id, action, async (row) => {
    const bot = await stores.bots.get(botId);
    if (!bot.enabled) throw new Error("This bot is paused. Resume it before applying changes.");
    const change = row.change;
    if (change.kind === "skill") {
      await new SkillStore(stores.bots).change(botId, change.change);
      return `Skill ${change.change.id} updated.`;
    }
    if (change.kind === "create-bot") {
      await validateBot(paseo, change.input);
      const created = await stores.bots.save(change.input);
      return `Created bot ${created.name}: ${created.id}`;
    }
    if (change.kind === "profile") {
      const saved = await stores.bots.applyProfile(botId, change.expected, change.soulRevision, change.change);
      return `Updated profile ${saved.id}.`;
    }
    if (change.kind === "workspace") return applyWorkspace(paseo, bot, row.id, change);
    if (change.kind === "automation-save") {
      if (change.runtime) await validateBot(paseo, { ...change.runtime, name: change.name, purpose: "", cwd: bot.cwd, enabled: true });
      const input = { name: change.name, prompt: change.prompt, schedule: change.schedule, runIn: change.runIn, runtime: change.runtime, active: false };
      if (change.id) {
        const { active: _active, ...patch } = input;
        await stores.automations.reviewed(botId, change.id, change.expected!, "update", patch);
        return `Updated automation ${change.id}.`;
      }
      const created = await stores.automations.create(botId, input);
      return `Created paused automation ${created.id}. Turn it on in Home when ready.`;
    }
    const current = await stores.automations.reviewed(botId, change.id, change.expected, change.action);
    if (change.action === "run") {
      if (!(await services.runAutomationNow(paseo, bot, current))) throw new Error("Automation is already running.");
    }
    return `Automation ${change.action} accepted.`;
  });
}

// Creates the approved workspace and starts its agent in the bot's worker mode. The agent is tagged with the
// slack-workspace source, so it gets no Botwise instructions, tools or MCP servers. Agent creation failing after the
// workspace exists throws, so the proposal ends uncertain and is never replayed.
export async function applyWorkspace(paseo: Paseo, bot: Bot, proposalId: string, change: Extract<Proposal["change"], { kind: "workspace" }>): Promise<string> {
  const project = (await paseo.projects.list()).projects.find((entry) => entry.projectId === change.projectId);
  if (!project) throw new Error(`Project ${change.projectName} is no longer in Paseo. Nothing was created.`);
  const metadata = { [BOT_METADATA_KEY]: { botId: bot.id, source: "slack-workspace", proposal: proposalId } };
  const source = change.isolation === "worktree"
    ? { kind: "worktree" as const, projectId: project.projectId, cwd: project.projectRootPath, action: "branch-off" as const, branchName: change.branch!, ...(change.base ? { baseBranch: change.base } : {}) }
    : { kind: "directory" as const, path: project.projectRootPath, projectId: project.projectId };
  const workspace = await paseo.workspaces.create({ source, title: change.title, background: false, metadata });
  const provider = bot.provider.split("/")[0];
  try {
    const modes = bot.workerMode.kind === "fast" ? ((await paseo.providers.waitForReady()).entries.find((entry) => entry.provider === provider)?.modes ?? []).map((mode) => mode.id) : [];
    await paseo.workspaces.ref(workspace.id).agents.create({ idempotencyKey: `botwise-slack-workspace:${proposalId}`, clientMessageId: `botwise-slack-workspace:${proposalId}:initial`, config: workerConfig(bot, modes), title: change.title, background: false, prompt: change.prompt, metadata });
  } catch (error) {
    throw new Error(`Workspace ${workspace.id} created; agent not started: ${error instanceof Error ? error.message : String(error)}`);
  }
  return `Workspace ${change.title} created in ${project.projectDisplayName}; agent started.`;
}
