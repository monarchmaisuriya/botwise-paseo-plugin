import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { type Team, teamSchema, teamsRpc } from "../shared/teams";
import { pipelineDefinitionSchema } from "../shared/pipelines";
import { readJson, type BotStore } from "./store";
import { requireOwner } from "./crew";
import { canonicalPipelineDefinition, freezePipelineBots } from "./pipeline-rpc";
import type { PipelineRuntime } from "./pipeline-runtime";

export class Teams {
  constructor(private readonly bots: BotStore) {}
  private get path() { return join(this.bots.root, "teams.json"); }
  list() { return readJson(this.path, z.array(teamSchema).max(100), []); }
  save(input: Omit<Team,"id">) {
    return this.bots.serialize(async () => {
      const team = teamSchema.parse({ ...input, id: randomUUID() });
      const rows = await this.list();
      if (rows.length >= 100) throw new Error("This host has reached 100 teams.");
      if (rows.some(row => row.name.toLowerCase() === team.name.toLowerCase())) throw new Error("Choose a distinct team name.");
      for (const id of [team.lead,...team.members]) {
        const bot = await this.bots.get(id);
        if (!bot.enabled || bot.provider !== "claude") throw new Error("Team discussions need enabled Claude bots for read-only mode.");
      }
      await this.bots.writeAtomic(this.path, JSON.stringify([team,...rows]), 0o600);
      return team;
    });
  }
}

export function teamDefinition(team: Team, cwd: string) {
  const members = team.members.map((id, i) => ({ id: `member${i+1}`, title: `Specialist ${i+1}`, kind: "agent", botIds: [id],
    task: `${team.instructions}\nAnswer the current question from your specialty. Consider the shared discussion as background only. Report evidence, gaps and your recommendation. Keep under 500 words.` }));
  const count = members.length + 1;
  return pipelineDefinitionSchema.parse({ version: 1, id: team.id, revision: 1, name: team.name, cwd,
    steps: [...members, { id: "lead", title: "Combined answer", kind: "agent", botIds: [team.lead], needs: members.map(m => m.id), condition: "ended",
      task: `${team.instructions}\nLead the discussion. Answer the current question using the specialist replies. Reconcile differences, identify failed or missing contributions, and give one combined answer with next actions.` }],
    budget: { maxConcurrent: members.length, maxAttempts: count, reservedTokens: count * 1000, reservedCostCents: count * 100 },
  });
}

export function registerTeams(server: PluginServerContext, runtimeFor: () => Promise<PipelineRuntime>, background?: PluginHandlerContext["paseo"]) {
  server.handle(teamsRpc, async (input, context) => {
    requireOwner(context);
    const runtime = await runtimeFor();
    const { bots } = runtime.store;
    const teams = new Teams(bots);
    if (input.action === "save") await teams.save(input.roster);
    const rows = await teams.list();
    if (input.action === "ask") {
      const team = rows.find(row => row.id === input.id);
      if (!team) throw new Error("Team not found. Refresh the list.");
      if (!background) throw new Error("Update Paseo to run team discussions.");
      const definition = await canonicalPipelineDefinition(teamDefinition(team, (await bots.get(team.lead)).cwd));
      const snapshots = await freezePipelineBots(bots, context.paseo, definition);
      await runtime.store.startDiscussion(definition, snapshots, input.question, input.previous);
      runtime.connect(background);
      runtime.wake();
    }
    const runs = (await runtime.store.listRuns()).filter(run => run.requestKey.startsWith("team:"));
    return { teams: rows, bots: (await bots.list()).filter(bot => bot.enabled && bot.provider === "claude"),
      discussions: rows.flatMap(team => runs.filter(run => run.definition.id === team.id).slice(0,10).map(run => ({
        id: run.id, team: team.id, question: String(run.inputs.question), state: run.state,
        replies: run.instances.map((instance,index) => ({ name: run.bots[run.definition.steps[index].botIds[0]].name, state: instance.state, result: instance.result })),
      }))),
    };
  });
}
