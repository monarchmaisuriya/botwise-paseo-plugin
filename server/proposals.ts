import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { proposalSchema, type Proposal } from "../shared/workflows";
import { type BotStore, readJson } from "./store";
import { SkillStore } from "./skills";

export class ProposalStore {
  constructor(private readonly bots: BotStore) {}
  private path(botId: string) { return join(this.bots.dir(botId), "proposals.json"); }
  recover(botId: string): Promise<void> {
    return this.bots.serialize(async () => {
      const rows = await this.list(botId);
      if (!rows.some((row) => row.state === "applying")) return;
      for (const row of rows) if (row.state === "applying") { row.state = "uncertain"; row.result = "Application tracking was interrupted. Inspect the target; this action will not be replayed."; }
      await this.bots.writeAtomic(this.path(botId), JSON.stringify(rows, null, 2));
    });
  }
  async list(botId: string): Promise<Proposal[]> {
    await this.bots.get(botId);
    return readJson(this.path(botId), z.array(proposalSchema), []);
  }
  create(botId: string, agentId: string, title: string, change: Proposal["change"]): Promise<Proposal> {
    return this.bots.serialize(async () => {
      const rows = await this.list(botId);
      if (rows.filter((row) => row.state === "pending").length >= 30) throw new Error("Review the 30 pending changes before proposing more.");
      let before: string | null = null;
      if (change.kind === "skill") {
        const skills = new SkillStore(this.bots);
        const skillChange = change.change;
        before = (await skills.list(botId)).find((skill) => skill.id === skillChange.id)?.text ?? null;
        if (skillChange.action === "restore") change = { kind: "skill", change: { action: "save", id: skillChange.id, revision: skillChange.revision, text: await skills.restoreText(botId, skillChange.id) } };
      }
      if (change.kind === "profile") {
        const bot = await this.bots.get(botId);
        before = JSON.stringify({ name: bot.name, purpose: bot.purpose, soul: (await this.bots.readFile(botId, "soul")).text }, null, 2);
      }
      if (change.kind === "automation" || change.kind === "automation-save") before = change.expected;
      const proposal = proposalSchema.parse({ id: randomBytes(8).toString("hex"), botId, agentId, title, change, before, state: "pending", createdAt: new Date().toISOString(), result: null });
      const unresolved = rows.filter((row) => ["pending", "applying", "uncertain"].includes(row.state));
      if (unresolved.length >= 100) throw new Error("Review unresolved changes before proposing more.");
      const terminal = rows.filter((row) => ["applied", "rejected"].includes(row.state)).slice(0, 100);
      await this.bots.writeAtomic(this.path(botId), JSON.stringify([proposal, ...unresolved, ...terminal], null, 2));
      return proposal;
    });
  }
  async decide(botId: string, id: string, action: "approve" | "reject", apply: (proposal: Proposal) => Promise<string>): Promise<Proposal> {
    const claimed = await this.bots.serialize(async () => {
      const rows = await this.list(botId);
      const row = rows.find((entry) => entry.id === id);
      if (!row) throw new Error("This proposed change no longer exists.");
      if (row.state === "applying") {
        return { row, run: false };
      }
      if (row.state !== "pending") return { row, run: false };
      row.state = action === "reject" ? "rejected" : "applying";
      await this.bots.writeAtomic(this.path(botId), JSON.stringify(rows, null, 2));
      return { row, run: action === "approve" };
    });
    if (!claimed.run) return claimed.row;
    let state: Proposal["state"] = "applied";
    let result: string;
    try { result = await apply(claimed.row); }
    catch (error) { state = "uncertain"; result = `Could not confirm application: ${error instanceof Error ? error.message : String(error)}. Inspect the target before proposing again.`; }
    return this.bots.serialize(async () => {
      const rows = await this.list(botId);
      const row = rows.find((entry) => entry.id === id);
      if (!row) throw new Error("Application record is missing; inspect the target before continuing.");
      row.state = state;
      row.result = result;
      await this.bots.writeAtomic(this.path(botId), JSON.stringify(rows, null, 2));
      return row;
    });
  }
}
