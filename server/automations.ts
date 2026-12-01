import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { type Automation, type AutomationRun, automationSchema, MAX_AUTOMATIONS, MAX_RUNS_KEPT, MAX_SUGGESTIONS, type Schedule, type Suggestion, suggestionSchema } from "../shared/items";
import { parseCron, scheduleToCron } from "./cron";
import { type BotStore, readJson } from "./store";

// A bot's automations (automations.json) and its look-around suggestions (suggestions.json).
export class AutomationStore {
  constructor(private readonly bots: BotStore) {}

  private path(botId: string, file: "automations" | "suggestions"): string {
    return join(this.bots.dir(botId), `${file}.json`);
  }

  async list(botId: string): Promise<Automation[]> {
    await this.bots.get(botId);
    return readJson(this.path(botId, "automations"), z.array(automationSchema), []);
  }

  private change<T>(botId: string, apply: (automations: Automation[]) => T): Promise<T> {
    return this.bots.serialize(async () => {
      const automations = await this.list(botId);
      const result = apply(automations);
      await this.bots.writeAtomic(this.path(botId, "automations"), `${JSON.stringify(automations, null, 2)}\n`);
      return result;
    });
  }

  create(botId: string, input: { name: string; prompt: string; schedule: Schedule; runIn: Automation["runIn"]; active: boolean }, now = new Date()): Promise<Automation> {
    parseCron(scheduleToCron(input.schedule));
    return this.change(botId, (automations) => {
      if (automations.length >= MAX_AUTOMATIONS) throw new Error(`A bot can have ${MAX_AUTOMATIONS} automations.`);
      // A new automation's first slot is after it was made; it never catches up on earlier ones.
      const automation = automationSchema.parse({ id: randomBytes(5).toString("hex"), ...input, name: input.name.trim(), prompt: input.prompt.trim(), createdAt: now.toISOString(), lastSlot: now.toISOString(), runs: [] });
      automations.push(automation);
      return automation;
    });
  }

  update(botId: string, id: string, patch: Partial<Pick<Automation, "name" | "prompt" | "schedule" | "runIn" | "active">>, now = new Date()): Promise<Automation> {
    if (patch.schedule) parseCron(scheduleToCron(patch.schedule));
    return this.change(botId, (automations) => {
      const automation = automations.find((candidate) => candidate.id === id);
      if (!automation) throw new Error("That automation no longer exists.");
      // Turning one back on starts from now, so it does not run a slot it missed while paused.
      if (patch.active && !automation.active) automation.lastSlot = now.toISOString();
      Object.assign(automation, patch);
      return automationSchema.parse(automation);
    });
  }

  remove(botId: string, id: string): Promise<void> {
    return this.change(botId, (automations) => {
      const index = automations.findIndex((candidate) => candidate.id === id);
      if (index === -1) throw new Error("That automation no longer exists.");
      automations.splice(index, 1);
    });
  }

  // Claims a slot before a run starts, so a reload or a second tick never starts it twice. False when taken.
  claim(botId: string, id: string, slot: string, run: AutomationRun): Promise<boolean> {
    return this.change(botId, (automations) => {
      const automation = automations.find((candidate) => candidate.id === id);
      if (!automation) return false;
      if (automation.lastSlot && automation.lastSlot >= slot) return false;
      automation.lastSlot = slot;
      automation.runs = [run, ...automation.runs].slice(0, MAX_RUNS_KEPT);
      return true;
    });
  }

  // A run outside the schedule (Run now): recorded, without moving the schedule's last slot.
  record(botId: string, id: string, run: AutomationRun): Promise<void> {
    return this.change(botId, (automations) => {
      const automation = automations.find((candidate) => candidate.id === id);
      if (!automation) throw new Error("That automation no longer exists.");
      automation.runs = [run, ...automation.runs].slice(0, MAX_RUNS_KEPT);
    });
  }

  finish(botId: string, id: string, at: string, patch: Partial<AutomationRun>): Promise<void> {
    return this.change(botId, (automations) => {
      const run = automations.find((candidate) => candidate.id === id)?.runs.find((candidate) => candidate.at === at);
      if (run) Object.assign(run, patch);
    }).catch(() => undefined);
  }

  async suggestions(botId: string): Promise<Suggestion[]> {
    await this.bots.get(botId);
    return readJson(this.path(botId, "suggestions"), z.array(suggestionSchema), []);
  }

  private changeSuggestions<T>(botId: string, apply: (list: Suggestion[]) => T): Promise<T> {
    return this.bots.serialize(async () => {
      const list = await this.suggestions(botId);
      const result = apply(list);
      await this.bots.writeAtomic(this.path(botId, "suggestions"), `${JSON.stringify(list, null, 2)}\n`);
      return result;
    });
  }

  // A look-around run adds at most MAX_SUGGESTIONS; the newest are kept, a few runs' worth.
  suggest(botId: string, input: Omit<Suggestion, "id" | "at">, now = new Date()): Promise<Suggestion> {
    return this.changeSuggestions(botId, (list) => {
      const suggestion = suggestionSchema.parse({ ...input, id: randomBytes(5).toString("hex"), at: now.toISOString() });
      list.unshift(suggestion);
      list.splice(MAX_SUGGESTIONS * 3);
      return suggestion;
    });
  }

  dismiss(botId: string, id: string): Promise<Suggestion | null> {
    return this.changeSuggestions(botId, (list) => {
      const index = list.findIndex((candidate) => candidate.id === id);
      return index === -1 ? null : list.splice(index, 1)[0];
    });
  }
}
