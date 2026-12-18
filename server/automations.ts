import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { type Automation, type AutomationRun, automationSchema, MAX_AUTOMATIONS, MAX_RUNS_KEPT, MAX_SUGGESTIONS, type Schedule, type Suggestion, suggestionSchema } from "../shared/items";
import { parseCron, scheduleToCron } from "./cron";
import { type BotStore, readJson } from "./store";
import { mondayOf } from "./week-workspace";

export const MAX_ACTIVE_RUNS = 20;
export function dispatchFingerprint(automation: Pick<Automation, "runIn" | "schedule" | "runtime" | "prompt" | "name" | "folder">): string {
  return JSON.stringify([automation.runIn, automation.schedule, automation.runtime, automation.prompt, automation.name, automation.folder ?? null]);
}
export const MAX_PROTECTED_RUNS = 100;
const ACTIVE_OUTCOMES = ["running", "waiting_permission", "unknown"];
const ACTIVE_PHASES = ["creating", "dispatching", "running", "waiting_permission", "unknown"];
export function activeRun(run: AutomationRun): boolean {
  return !run.acknowledgedAt && (ACTIVE_OUTCOMES.includes(run.outcome ?? "") || ACTIVE_PHASES.includes(run.phase ?? "") || (!run.outcome && run.status === "running"));
}
export function protectedRun(run: AutomationRun): boolean {
  return !run.acknowledgedAt && (activeRun(run) || run.delivery === "sending" || run.delivery === "uncertain");
}
function retainRuns(runs: AutomationRun[]): AutomationRun[] {
  let resolved = 0;
  return runs.filter((run) => protectedRun(run) || resolved++ < MAX_RUNS_KEPT);
}
function uniqueRun(rows: Automation[], input: AutomationRun): AutomationRun {
  const used = new Set(rows.flatMap((row) => row.runs.map((run) => run.at)));
  let at = input.at;
  if (used.has(at)) {
    let time = Date.parse(at);
    if (!Number.isFinite(time)) time = Date.now();
    do { at = new Date(++time).toISOString(); } while (used.has(at));
  }
  return { ...input, at, id: randomUUID(), observedAt: new Date().toISOString() };
}

export function afterDue(automation: Automation, rows: Automation[]): Date | null {
  if (!automation.active || !automation.after?.length) return null;
  const base = Date.parse(automation.lastSlot ?? automation.createdAt);
  if (!Number.isFinite(base)) return null;
  let newest = base;
  let week: string | undefined;
  const timezone = automation.schedule.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (const id of automation.after) {
    const prerequisite = rows.find((row) => row.id === id);
    if (!prerequisite?.active || prerequisite.runIn === "home") return null;
    if (automation.runIn === "week" && (prerequisite.runIn !== "week" || (prerequisite.schedule.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone) !== timezone)) return null;
    let latest: AutomationRun | undefined;
    let slot = -Infinity;
    for (const run of prerequisite.runs) {
      if (run.trigger !== "scheduled" || !run.slot) continue;
      const time = Date.parse(run.slot);
      if (!Number.isFinite(time) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(run.slot)) continue;
      if (time > slot) { latest = run; slot = time; }
    }
    if (!latest || latest.phase !== "ended" || slot <= base) return null;
    if (automation.runIn === "week") {
      const prerequisiteWeek = mondayOf(new Date(slot), timezone);
      if (week !== undefined && week !== prerequisiteWeek) return null;
      week = prerequisiteWeek;
    }
    newest = Math.max(newest, slot);
  }
  return new Date(newest);
}

// A bot's automations (automations.json) and its look-around suggestions (suggestions.json).
export class AutomationStore {
  constructor(private readonly bots: BotStore) {}

  recover(botId: string): Promise<void> {
    return this.change(botId, (automations) => {
      for (const automation of automations) for (const run of automation.runs) {
        if (run.delivery === "sending") { run.delivery = "uncertain"; run.deliveryNote = "Result delivery was interrupted. Inspect Home Chat before sending again; the run has not been replayed."; run.note = run.deliveryNote; }
        if (!run.acknowledgedAt && (run.status === "running" || ["creating", "dispatching", "running", "waiting_permission"].includes(run.phase ?? ""))) {
          run.outcome = "unknown";
          run.phase = "unknown";
          run.status = "skipped";
          run.dispatchNote = "Tracking was interrupted. Execution may still exist. Inspect the run's agent; it has not been relaunched.";
          run.note = run.dispatchNote;
          run.observedAt = new Date().toISOString();
        }
      }
    });
  }

  private path(botId: string, file: "automations" | "suggestions"): string {
    return join(this.bots.dir(botId), `${file}.json`);
  }

  async list(botId: string): Promise<Automation[]> {
    await this.bots.get(botId);
    return this.read(botId);
  }

  // The automations of a bot the caller already holds, without looking it up again.
  read(botId: string): Promise<Automation[]> {
    return readJson(this.path(botId, "automations"), z.array(automationSchema), []);
  }

  private change<T>(botId: string, apply: (automations: Automation[]) => T): Promise<T> {
    return this.bots.serialize(async () => {
      const automations = await this.list(botId);
      const result = apply(automations);
      for (const automation of automations) automation.runs = retainRuns(automation.runs);
      const next = z.array(automationSchema).parse(automations);
      await this.bots.writeAtomic(this.path(botId, "automations"), `${JSON.stringify(next, null, 2)}\n`);
      return result;
    });
  }

  create(botId: string, input: { name: string; prompt: string; schedule: Schedule; runIn: Automation["runIn"]; active: boolean; runtime?: Automation["runtime"]; overlapPolicy?: Automation["overlapPolicy"]; after?: string[]; folder?: string | null; item?: number | null }, now = new Date()): Promise<Automation> {
    parseCron(scheduleToCron(input.schedule));
    this.validate(input);
    return this.change(botId, (automations) => {
      if (automations.length >= MAX_AUTOMATIONS) throw new Error(`A bot can have ${MAX_AUTOMATIONS} automations.`);
      // A new automation's first slot is after it was made; it never catches up on earlier ones.
      const automation = automationSchema.parse({ id: randomBytes(5).toString("hex"), ...input, name: input.name.trim(), prompt: input.prompt.trim(), createdAt: now.toISOString(), lastSlot: now.toISOString(), runs: [] });
      this.validateAfter(automation, automations);
      automations.push(automation);
      return automation;
    });
  }

  update(botId: string, id: string, patch: Partial<Pick<Automation, "name" | "prompt" | "schedule" | "runIn" | "active" | "runtime" | "overlapPolicy" | "after" | "folder" | "item">>, now = new Date()): Promise<Automation> {
    if (patch.schedule) parseCron(scheduleToCron(patch.schedule));
    return this.change(botId, (automations) => {
      const automation = automations.find((candidate) => candidate.id === id);
      if (!automation) throw new Error("That automation no longer exists.");
      this.validate({ ...automation, ...patch });
      this.validateAfter({ ...automation, ...patch }, automations);
      // Turning one back on starts from now, so it does not run a slot it missed while paused.
      if (patch.active && !automation.active) automation.lastSlot = now.toISOString();
      Object.assign(automation, patch);
      return automationSchema.parse(automation);
    });
  }

  reviewed(botId: string, id: string, expected: string, action: "update" | "pause" | "resume" | "delete" | "run", patch: Partial<Pick<Automation, "name" | "prompt" | "schedule" | "runIn" | "runtime" | "overlapPolicy">> = {}): Promise<Automation> {
    if (Object.prototype.hasOwnProperty.call(patch, "folder") || Object.prototype.hasOwnProperty.call(patch, "after")) return Promise.reject(new Error("Reviewed bot changes cannot set owner-only folder or Run after settings."));
    return this.change(botId, (rows) => {
      const index = rows.findIndex((row) => row.id === id);
      const row = rows[index];
      if (!row || JSON.stringify(row) !== expected) throw new Error("Automation changed since the preview. Propose again.");
      if (action === "delete") {
        this.assertNotReferenced(rows, id);
        if (row.runs.some(protectedRun)) throw new Error("Automation has protected runs. Inspect and acknowledge unknown tracking before deleting.");
        rows.splice(index, 1);
      }
      else if (action === "update") {
        this.validate({ ...row, ...patch });
        this.validateAfter({ ...row, ...patch }, rows);
        if (patch.schedule) parseCron(scheduleToCron(patch.schedule));
        Object.assign(row, automationSchema.parse({ ...row, ...patch }));
      } else if (action === "pause" || action === "resume") {
        if (action === "resume" && !row.active) row.lastSlot = new Date().toISOString();
        row.active = action === "resume";
      }
      return structuredClone(row);
    });
  }

  beginTurn(botId: string, id: string, at: string, agentId: string, turnId: string | null): Promise<void> {
    return this.change(botId, (rows) => {
      const run = rows.find((row) => row.id === id)?.runs.find((row) => row.at === at);
      if (run && run.agentId === agentId && ["running", "waiting_permission"].includes(run.outcome ?? "") && run.turnId == null && turnId) {
        run.turnId = turnId;
        run.phase = "running";
        run.startedAt ??= new Date().toISOString();
        run.observedAt = new Date().toISOString();
      }
    });
  }

  completeTurn(botId: string, id: string, at: string, agentId: string, turnId: string | null, outcome: "succeeded" | "failed" | "canceled", note: string | null, deliver = false): Promise<boolean> {
    return this.change(botId, (rows) => {
      const run = rows.find((row) => row.id === id)?.runs.find((row) => row.at === at);
      if (!run || run.agentId !== agentId || !turnId || (run.turnId != null && run.turnId !== turnId)) return false;
      const exactUnknown = run.outcome === "unknown" && !run.acknowledgedAt && run.turnId === turnId;
      if (!["running", "waiting_permission"].includes(run.outcome ?? "") && !exactUnknown) return false;
      // Turn hooks do not wait: the first completion can reach storage before turn-before.
      run.turnId = turnId;
      run.status = outcome === "succeeded" ? "succeeded" : "failed";
      run.outcome = outcome;
      run.phase = "ended";
      run.endedAt = new Date().toISOString();
      run.observedAt = run.endedAt;
      run.note = note;
      if (deliver && run.delivery) return false;
      if (deliver) run.delivery = "sending";
      return true;
    });
  }

  private validate(input: { schedule: Schedule; runIn: Automation["runIn"]; runtime?: Automation["runtime"]; folder?: string | null }): void {
    if (input.runIn === "home" && input.folder != null) throw new Error("Home Chat runs use the bot's working folder. Choose another Runs in option to use a folder.");
    if (input.schedule.timezone) {
      try { new Intl.DateTimeFormat("en", { timeZone: input.schedule.timezone }); }
      catch { throw new Error("Use a valid IANA timezone, such as Asia/Kolkata."); }
    }
    if (input.runIn === "home" && input.runtime) throw new Error("Home Chat runs use that chat's existing model settings. Choose a new chat for independent settings.");
  }

  private assertNotReferenced(rows: Automation[], id: string): void {
    const names = rows.filter((row) => row.after?.includes(id)).map((row) => row.name);
    if (names.length) throw new Error(`${names.join(", ")} run after this automation. Remove it from their Run after first.`);
  }

  private validateAfter(automation: Automation, rows: Automation[]): void {
    const after = automation.after ?? [];
    if (after.length > 5) throw new Error("Run after can include at most 5 automations.");
    if (new Set(after).size !== after.length) throw new Error("Run after cannot include duplicates.");
    if (after.includes(automation.id)) throw new Error("Run after cannot include itself.");
    if (automation.runIn === "home") this.assertNotReferenced(rows, automation.id);
    const graph = new Map(rows.map((row) => [row.id, row]));
    graph.set(automation.id, automation);
    for (const dependent of graph.values()) {
      if (dependent.runIn !== "week") continue;
      for (const id of dependent.after ?? []) {
        if (dependent.id !== automation.id && id !== automation.id) continue;
        const prerequisite = graph.get(id);
        if (!prerequisite || prerequisite.runIn === "home") continue;
        if (prerequisite.runIn !== "week") throw new Error(`Run after: ${dependent.name} needs ${prerequisite.name} to run in a weekly workspace.`);
        const timezone = dependent.schedule.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
        const prerequisiteTimezone = prerequisite.schedule.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (timezone !== prerequisiteTimezone) throw new Error(`Run after: ${dependent.name} and ${prerequisite.name} must use the same timezone for their weekly workspace.`);
      }
    }
    const checked = new Set<string>();
    const visit = (id: string, path: string[]): void => {
      const row = graph.get(id);
      if (!row) throw new Error(`Run after: ${id} is not an automation of this bot.`);
      if (path.includes(id)) throw new Error(`Run after would make a loop: ${[...path, id].map((key) => graph.get(key)?.name ?? key).join(" -> ")}.`);
      if (checked.has(id)) return;
      if (row.runIn === "home") throw new Error(`Run after: ${row.name} runs in Home Chat and cannot signal completion.`);
      for (const next of row.after ?? []) visit(next, [...path, id]);
      checked.add(id);
    };
    for (const id of after) visit(id, [automation.id]);
  }

  remove(botId: string, id: string): Promise<void> {
    return this.change(botId, (automations) => {
      const index = automations.findIndex((candidate) => candidate.id === id);
      if (index === -1) throw new Error("That automation no longer exists.");
      this.assertNotReferenced(automations, id);
      if (automations[index].runs.some(protectedRun)) throw new Error("Automation has protected runs. Inspect and acknowledge unknown tracking before deleting.");
      automations.splice(index, 1);
    });
  }

  // Claims a slot before a run starts, so a reload or a second tick never starts it twice. False when taken.
  claim(botId: string, id: string, slot: string, run: AutomationRun): Promise<boolean> {
    return this.change(botId, (automations) => {
      const automation = automations.find((candidate) => candidate.id === id);
      if (!automation) return false;
      if (automation.lastSlot && automation.lastSlot >= slot) return false;
      if (protectedRun(run) && automation.runs.filter(protectedRun).length >= MAX_PROTECTED_RUNS) return false;
      automation.lastSlot = slot;
      automation.runs = retainRuns([run, ...automation.runs]);
      return true;
    });
  }

  // A run outside the schedule (Run now): recorded, without moving the schedule's last slot.
  record(botId: string, id: string, run: AutomationRun): Promise<void> {
    return this.change(botId, (automations) => {
      const automation = automations.find((candidate) => candidate.id === id);
      if (!automation) throw new Error("That automation no longer exists.");
      if (protectedRun(run) && automation.runs.filter(protectedRun).length >= MAX_PROTECTED_RUNS) throw new Error("100 protected runs retained. Inspect and acknowledge unknown tracking first.");
      automation.runs = retainRuns([run, ...automation.runs]);
    });
  }

  finish(botId: string, id: string, at: string, patch: Partial<AutomationRun>): Promise<void> {
    return this.change(botId, (automations) => {
      const run = automations.find((candidate) => candidate.id === id)?.runs.find((candidate) => candidate.at === at);
      if (!run) return;
      const next = { ...patch };
      delete next.id;
      delete next.at;
      delete next.slot;
      delete next.trigger;
      delete next.acknowledgedAt;
      delete next.acknowledgementNote;
      if (run.agentId) delete next.agentId;
      if (run.turnId) delete next.turnId;
      if (run.startedAt) delete next.startedAt;
      // Late create/send returns may add receipts, but cannot rewrite a completed hook.
      if (["launched", "succeeded", "failed", "canceled", "unknown"].includes(run.outcome ?? "")) {
        delete next.outcome;
        delete next.status;
        delete next.phase;
        delete next.endedAt;
        if (patch.outcome) delete next.note;
      }
      const phases = ["creating", "dispatching", "running", "waiting_permission"];
      if (next.phase && phases.includes(next.phase) && phases.indexOf(next.phase) < phases.indexOf(run.phase ?? "")) delete next.phase;
      if (run.delivery === "sent" && next.delivery && next.delivery !== "sent") {
        delete next.delivery;
        delete next.deliveryNote;
        delete next.note;
      }
      Object.assign(run, next, { observedAt: new Date().toISOString() });
      if (next.outcome && ["launched", "succeeded", "failed", "canceled"].includes(next.outcome)) {
        run.phase = "ended";
        if (next.outcome === "launched") run.status = "succeeded";
        run.endedAt ??= run.observedAt;
      } else if (next.outcome === "unknown") run.phase = "unknown";
      if (run.phase === "ended") run.endedAt ??= run.observedAt;
    });
  }

  async admit(botId: string, id: string, slot: string | null, input: AutomationRun, expectedAfter?: readonly string[], expectedDispatch?: string): Promise<{ admitted: boolean; reason: string | null; run: AutomationRun | null }> {
    return this.bots.serialize(async () => {
      const bot = await this.bots.get(botId);
      const rows = await this.list(botId);
      const automation = rows.find((row) => row.id === id);
      if (!automation) return { admitted: false, reason: "That automation no longer exists.", run: null };
      if (expectedDispatch !== undefined && dispatchFingerprint(automation) !== expectedDispatch) return { admitted: false, reason: "Automation settings changed since selection. Select the current configuration again.", run: null };
      if (!bot.enabled || (slot !== null && !automation.active)) return { admitted: false, reason: "Bot or schedule is paused.", run: null };
      if (slot !== null && expectedAfter !== undefined && JSON.stringify(automation.after ?? []) !== JSON.stringify(expectedAfter)) return { admitted: false, reason: "Run after changed since this scheduled run was selected.", run: null };
      if (slot !== null && automation.lastSlot && automation.lastSlot >= slot) return { admitted: false, reason: "Scheduled occurrence already consumed.", run: null };
      if (slot !== null && automation.after?.length && afterDue(automation, rows)?.toISOString() !== slot) return { admitted: false, reason: "Run after prerequisites are no longer ready for this slot.", run: null };
      if (automation.runs.filter(protectedRun).length >= MAX_PROTECTED_RUNS) {
        if (slot !== null) {
          automation.lastSlot = slot;
          await this.bots.writeAtomic(this.path(botId, "automations"), `${JSON.stringify(z.array(automationSchema).parse(rows), null, 2)}\n`);
        }
        return { admitted: false, reason: `100 protected runs retained. ${slot !== null ? "Scheduled occurrence skipped without dispatch; " : ""}inspect and acknowledge unknown tracking first.`, run: null };
      }
      const active = rows.reduce((count, row) => count + row.runs.filter(activeRun).length, 0);
      const reason = active >= MAX_ACTIVE_RUNS ? `Bot has ${active} active or unknown runs (limit 20). Inspect runs before trying again.` : automation.overlapPolicy === "skip" && automation.runs.some(activeRun) ? `Overlap skipped: this automation has ${automation.runs.filter(activeRun).length} active or unknown run(s). Inspect its runs.` : null;
      if (reason && slot === null) return { admitted: false, reason, run: null };
      const run = uniqueRun(rows, { ...input, slot, trigger: slot === null ? "manual" : "scheduled" });
      delete run.acknowledgedAt;
      delete run.acknowledgementNote;
      delete run.endedAt;
      if (reason) Object.assign(run, { status: "skipped", outcome: undefined, phase: "ended", endedAt: run.observedAt, note: reason });
      else {
        run.status = "running";
        run.outcome = "running";
        run.phase = input.phase === "dispatching" ? "dispatching" : "creating";
      }
      if (slot !== null) automation.lastSlot = slot;
      automation.runs = retainRuns([run, ...automation.runs]);
      const next = z.array(automationSchema).parse(rows);
      await this.bots.writeAtomic(this.path(botId, "automations"), `${JSON.stringify(next, null, 2)}\n`);
      return { admitted: !reason, reason, run };
    });
  }

  acknowledge(botId: string, id: string, at: string, expected: string, note: string): Promise<AutomationRun> {
    return this.change(botId, (rows) => {
      const run = rows.find((row) => row.id === id)?.runs.find((row) => row.at === at);
      if (!run || JSON.stringify(run) !== expected) throw new Error("Run changed since inspection. Refresh and inspect again; your note has not been saved.");
      if (!note.trim() || note.length > 2000) throw new Error("Add an acknowledgement note of 1-2000 characters.");
      if (run.acknowledgedAt || (run.outcome !== "unknown" && run.delivery !== "uncertain") || (activeRun(run) && run.outcome !== "unknown")) throw new Error("Only unknown execution or uncertain delivery can be acknowledged. This does not stop active work.");
      run.acknowledgedAt = new Date().toISOString();
      run.acknowledgementNote = note.trim();
      run.observedAt = run.acknowledgedAt;
      return structuredClone(run);
    });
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
