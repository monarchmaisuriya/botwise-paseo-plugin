import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { buildEnvelope, completeAttempt, readyInstances, reserveAttempt } from "./pipeline-engine";
import { PipelineStore } from "./pipeline-store";
import { BotStore } from "./store";
import { Teams, teamDefinition } from "./teams";

it("keeps a discussion after restart and waits for both specialists before synthesis", async () => {
  const root = await mkdtemp(join(tmpdir(), "crew-"));
  try {
    const bots = new BotStore(root);
    const create = (name: string) => bots.save({ name, purpose: "Test", provider: "claude", model: "test", modeId: null, enabled: true });
    const lead = await create("Lead"), a = await create("Design"), b = await create("Review");
    const team = await new Teams(bots).save({ name: "Launch", instructions: "Check risks", lead: lead.id, members: [a.id,b.id] });
    expect(await new Teams(new BotStore(root)).list()).toEqual([team]);
    const store = new PipelineStore(bots);
    const definition = teamDefinition(team, root);
    const frozen = [lead,a,b].map(bot => ({ name: bot.name, provider: bot.provider, model: bot.model, modeId: null, botId: bot.id, instructions: bot.name, thinkingOptionId: null, providerOptions: {} }));
    const admit = () => store.startDiscussion(definition, frozen, "Ship?", null);
    const run = await admit();
    await expect(admit()).rejects.toThrow(/changed|active/);
    expect(await store.listDefinitions()).toEqual([]);
    expect(readyInstances(run).map(i => i.id)).toEqual(["member1","member2"]);
    const reply = (step: string, result: string) => store.mutateRun(run.id, null, current => {
      const id = randomUUID();
      return completeAttempt(reserveAttempt(current,step,id),id,"turn","succeeded",result);
    });
    expect(readyInstances(await reply("member1","Ready")).map(i => i.id)).toEqual(["member2"]);
    const next = await reply("member2","Wait");
    expect(buildEnvelope(next,"lead").predecessors.map(p => p.result)).toEqual(["Ready","Wait"]);
    await reply("lead","Hold for review");
    const follow = await store.startDiscussion(definition, frozen, "Why?", run.id);
    expect(JSON.stringify(follow.inputs)).toContain("Hold for review");
    await expect(new Teams(bots).save({ ...team, members: [lead.id] })).rejects.toThrow();
  } finally { await rm(root,{recursive:true,force:true}); }
});
