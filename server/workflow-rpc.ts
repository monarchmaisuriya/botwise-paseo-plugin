import type { PluginServerContext } from "@getpaseo/plugin/server";
import { skillChangeRpc, skillPreviewRpc, skillsRpc, proposalsRpc, proposalActionRpc, delegationsRpc } from "../shared/workflows";
import { DelegationStore } from "./delegations";
import { withConnection, validateBot, type Services } from "./rpc";
import { SkillStore, previewSkill } from "./skills";
import { ProposalStore } from "./proposals";

export function registerWorkflowRpcs(server: PluginServerContext, services: Services) {
  const handle = withConnection(server, services.connect);
  handle(delegationsRpc, async ({ botId }) => ({ tasks: await new DelegationStore(await services.getStore()).list(botId) }));
  handle(skillsRpc, async ({ botId }) => ({ skills: await new SkillStore(await services.getStore()).list(botId) }));
  handle(skillChangeRpc, async ({ botId, change }) => ({ skills: await new SkillStore(await services.getStore()).change(botId, change) }));
  handle(skillPreviewRpc, async ({ source }) => previewSkill(source));
  handle(proposalsRpc, async ({ botId }) => ({ proposals: await new ProposalStore(await services.getStore()).list(botId) }));
  handle(proposalActionRpc, async ({ botId, id, action }, { paseo }) => {
    const stores = await services.getStores();
    const proposal = await new ProposalStore(stores.bots).decide(botId, id, action, async (row) => {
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
    return { proposal };
  });
}
