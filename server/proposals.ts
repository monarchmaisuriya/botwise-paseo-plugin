import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { proposalChangeSchema, proposalSchema, type Proposal } from "../shared/workflows";
import { type BotStore, readJson } from "./store";
import { SkillStore } from "./skills";

const warned = new Set<string>();
const KNOWN_KINDS = new Set<unknown>(proposalChangeSchema.options.map((option) => option.shape.kind.value));

export class ProposalStore {
  constructor(private readonly bots: BotStore) {}
  private path(botId: string) { return join(this.bots.dir(botId), "proposals.json"); }
  // Rows of a kind this version does not know (written by a newer one) are left out of every list and kept on disk.
  private async read(botId: string): Promise<{ rows: Proposal[]; unknown: unknown[] }> {
    await this.bots.get(botId);
    const raw = await readJson(this.path(botId), z.array(z.unknown()), []);
    const rows: Proposal[] = [];
    const unknown: unknown[] = [];
    for (const entry of raw) {
      const parsed = proposalSchema.safeParse(entry);
      if (parsed.success) rows.push(parsed.data);
      else if (KNOWN_KINDS.has((entry as { change?: { kind?: unknown } } | null)?.change?.kind)) throw new Error(`Cannot read ${this.path(botId)}: ${parsed.error.message}`);
      else unknown.push(entry);
    }
    if (unknown.length && !warned.has(botId)) {
      warned.add(botId);
      console.log(`botwise: ${unknown.length} proposed change(s) of ${botId} were written by a newer Botwise and are not shown`);
    }
    return { rows, unknown };
  }
  private write(botId: string, rows: Proposal[], unknown: unknown[]): Promise<void> {
    return this.bots.writeAtomic(this.path(botId), JSON.stringify([...rows, ...unknown], null, 2));
  }
  recover(botId: string): Promise<void> {
    return this.bots.serialize(async () => {
      const { rows, unknown } = await this.read(botId);
      if (!rows.some((row) => row.state === "applying")) return;
      for (const row of rows) if (row.state === "applying") { row.state = "uncertain"; row.result = "Application tracking was interrupted. Inspect the target; this action will not be replayed."; }
      await this.write(botId, rows, unknown);
    });
  }
  async list(botId: string): Promise<Proposal[]> {
    return (await this.read(botId)).rows;
  }
  // Before going back to a version that cannot read workspace requests, they are removed; returns how many.
  removeWorkspaceRequests(botId: string): Promise<number> {
    return this.bots.serialize(async () => {
      const { rows, unknown } = await this.read(botId);
      const kept = rows.filter((row) => row.change.kind !== "workspace");
      if (kept.length !== rows.length) await this.write(botId, kept, unknown);
      return rows.length - kept.length;
    });
  }
  create(botId: string, agentId: string, title: string, change: Proposal["change"], admit: (rows: Proposal[]) => void = () => undefined): Promise<Proposal> {
    return this.bots.serialize(async () => {
      const { rows, unknown } = await this.read(botId);
      admit(rows);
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
      await this.write(botId, [proposal, ...unresolved, ...terminal], unknown);
      return proposal;
    });
  }
  async decide(botId: string, id: string, action: "approve" | "reject", apply: (proposal: Proposal) => Promise<string>): Promise<Proposal> {
    const claimed = await this.bots.serialize(async () => {
      const { rows, unknown } = await this.read(botId);
      const row = rows.find((entry) => entry.id === id);
      if (!row) throw new Error("This proposed change no longer exists.");
      if (row.state === "applying") {
        return { row, run: false };
      }
      if (row.state !== "pending") return { row, run: false };
      row.state = action === "reject" ? "rejected" : "applying";
      await this.write(botId, rows, unknown);
      return { row, run: action === "approve" };
    });
    if (!claimed.run) return claimed.row;
    let state: Proposal["state"] = "applied";
    let result: string;
    try { result = await apply(claimed.row); }
    catch (error) { state = "uncertain"; result = `Could not confirm application: ${error instanceof Error ? error.message : String(error)}. Inspect the target before proposing again.`; }
    return this.bots.serialize(async () => {
      const { rows, unknown } = await this.read(botId);
      const row = rows.find((entry) => entry.id === id);
      if (!row) throw new Error("Application record is missing; inspect the target before continuing.");
      row.state = state;
      row.result = result;
      await this.write(botId, rows, unknown);
      return row;
    });
  }
}
