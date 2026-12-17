import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { type Bot, LOOK_AROUND_EVERY } from "../shared/bots";
import type { Automation } from "../shared/items";
import { afterDue, type AutomationStore } from "./automations";
import { backgroundSupported } from "./background";
import { dueSlot } from "./cron";
import { followUpDue } from "./follow-up";

type PaseoApi = PluginHandlerContext["paseo"];

export const TICK_MS = 30_000;
export const GRACE_MS = 30 * 60_000;
export const MAX_BACKGROUND_AT_ONCE = 2;
const TIDY_FROM_HOUR = 3;
const TIDY_UNTIL_HOUR = 8;

// The look-around slot due now, or null: the newest preset hour at or before now (weekdays only when set) that
// is later than the last look and within the grace period.
export function lookAroundDue(bot: Bot, now: Date): Date | null {
  if (!bot.enabled || !bot.lookAround.on || !backgroundSupported(bot)) return null;
  if (bot.lookAround.weekdaysOnly && (now.getDay() === 0 || now.getDay() === 6)) return null;
  const last = bot.lastLookAt ? Date.parse(bot.lastLookAt) : 0;
  const hours = [...LOOK_AROUND_EVERY[bot.lookAround.every]].reverse();
  for (const hour of hours) {
    const slot = new Date(now);
    slot.setHours(hour, 0, 0, 0);
    if (slot.getTime() > now.getTime()) continue;
    if (now.getTime() - slot.getTime() > GRACE_MS) return null;
    return slot.getTime() > last ? slot : null;
  }
  return null;
}

// The next look-around time, for the Up next row.
export function nextLookAround(bot: Bot, now: Date): Date | null {
  if (!bot.lookAround.on || !backgroundSupported(bot)) return null;
  for (let day = 0; day < 8; day++) {
    const date = new Date(now);
    date.setDate(now.getDate() + day);
    if (bot.lookAround.weekdaysOnly && (date.getDay() === 0 || date.getDay() === 6)) continue;
    for (const hour of LOOK_AROUND_EVERY[bot.lookAround.every]) {
      date.setHours(hour, 0, 0, 0);
      if (date.getTime() > now.getTime()) return new Date(date);
    }
  }
  return null;
}

// Memory upkeep runs once between 3 and 8 AM, after a day with new chats, nightly or weekly.
export function tidyDue(bot: Bot, now: Date): boolean {
  if (!bot.enabled || !bot.memoryEnabled || !bot.tidyUp.on) return false;
  if (now.getHours() < TIDY_FROM_HOUR || now.getHours() >= TIDY_UNTIL_HOUR) return false;
  const last = bot.lastTidyAt ? Date.parse(bot.lastTidyAt) : 0;
  const tonight = new Date(now);
  tonight.setHours(TIDY_FROM_HOUR, 0, 0, 0);
  if (last >= tonight.getTime()) return false;
  if (bot.tidyUp.every === "week" && now.getTime() - last < 6.5 * 86_400_000) return false;
  const chat = bot.lastChatAt ? Date.parse(bot.lastChatAt) : 0;
  return chat > last;
}

export function nextTidy(bot: Bot, now: Date): Date | null {
  if (!bot.memoryEnabled || !bot.tidyUp.on) return null;
  const next = new Date(now);
  next.setHours(TIDY_FROM_HOUR, 0, 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next;
}

export function automationDue(automation: Automation, now: Date, rows: Automation[] = []): Date | null {
  if (!automation.active) return null;
  if (automation.after?.length) return afterDue(automation, rows);
  const after = new Date(automation.lastSlot ?? automation.createdAt);
  if (automation.schedule.everyMinutes) return intervalSlot(automation.schedule.everyMinutes, after, now);
  return dueSlot(automation.schedule, after, now, GRACE_MS);
}

// The newest whole interval after the last slot that has passed, within the grace period; earlier missed ones are
// skipped, as for clock schedules.
export function intervalSlot(everyMinutes: number, after: Date, now: Date): Date | null {
  const step = everyMinutes * 60_000;
  const elapsed = Math.floor((now.getTime() - after.getTime()) / step);
  if (elapsed < 1) return null;
  const slot = new Date(after.getTime() + elapsed * step);
  return now.getTime() - slot.getTime() > GRACE_MS ? null : slot;
}

export type SchedulerDeps = {
  listBots(): Promise<Bot[]>;
  automations: AutomationStore;
  runAutomation(paseo: PaseoApi, bot: Bot, automation: Automation, slot: Date): Promise<void>;
  lookAround(paseo: PaseoApi, bot: Bot): Promise<unknown>;
  tidyUp(paseo: PaseoApi, bot: Bot): Promise<unknown>;
  followUp?(paseo: PaseoApi, bot: Bot, slot: Date): Promise<unknown>;
  log(line: string): void;
};

// One loop for every bot. It needs the daemon connection, which the plugin process shares with every handler;
// it is captured from the first call that has one. Background runs (look around, tidy-up) are limited to
// MAX_BACKGROUND_AT_ONCE across bots; automations run as the owner set them up.
export class Scheduler {
  private paseo: PaseoApi | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  private readonly busy = new Set<string>();

  constructor(private readonly deps: SchedulerDeps) {}

  connect(paseo: PaseoApi): void {
    this.paseo = paseo;
    this.timer ??= setInterval(() => void this.tick(), TICK_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  backgroundBusy(): boolean {
    return [...this.busy].filter((key) => key.startsWith("look:") || key.startsWith("tidy:")).length >= MAX_BACKGROUND_AT_ONCE;
  }

  isRunning(key: string): boolean {
    return this.busy.has(key);
  }

  // Runs a job in the background, at most one per key.
  start(key: string, job: () => Promise<unknown>): boolean {
    if (this.busy.has(key)) return false;
    this.busy.add(key);
    void job()
      .catch((error: unknown) => this.deps.log(`botwise: ${key} failed: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => this.busy.delete(key));
    return true;
  }

  async tick(now = new Date()): Promise<void> {
    const paseo = this.paseo;
    if (!paseo || this.ticking) return;
    this.ticking = true;
    try {
      for (const bot of await this.deps.listBots()) {
        if (!bot.enabled) continue;
        const rows = await this.deps.automations.list(bot.id).catch(() => []);
        for (const automation of rows) {
          const slot = automationDue(automation, now, rows);
          if (slot) this.start(`automation:${bot.id}:${automation.id}`, () => this.deps.runAutomation(paseo, bot, automation, slot));
        }
        // Follow-up only queues a message in Home Chat; it starts no background run, so busy look-arounds never starve it.
        const followUpSlot = this.deps.followUp ? followUpDue(bot, now) : null;
        if (followUpSlot) this.start(`followup:${bot.id}`, () => this.deps.followUp!(paseo, bot, followUpSlot));
        if (this.backgroundBusy()) continue;
        if (lookAroundDue(bot, now)) this.start(`look:${bot.id}`, () => this.deps.lookAround(paseo, bot));
        else if (tidyDue(bot, now)) this.start(`tidy:${bot.id}`, () => this.deps.tidyUp(paseo, bot));
      }
    } catch (error) {
      this.deps.log(`botwise: scheduler tick failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.ticking = false;
    }
  }
}
