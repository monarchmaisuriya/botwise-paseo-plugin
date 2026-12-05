import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { BOT_METADATA_KEY, type Bot } from "../shared/bots";
import type { Automation } from "../shared/items";
import { inZone } from "./cron";
import { runtimeConfig } from "./providers";
import type { BotStore } from "./store";

type Paseo = PluginHandlerContext["paseo"];
const pending = new Map<string, Promise<unknown>>();

export function mondayOf(slot: Date, timezone = Intl.DateTimeFormat().resolvedOptions().timeZone): string {
  if (!Number.isFinite(slot.getTime())) throw new Error("Weekly workspace needs a valid run date.");
  const day = inZone(slot, timezone);
  const monday = new Date(Date.UTC(day.year, day.month - 1, day.day - (day.weekday + 6) % 7));
  return monday.toISOString().slice(0, 10);
}

export function ensureWeekWorkspace(paseo: Paseo, bots: BotStore, bot: Bot, monday: string): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(monday)) return Promise.reject(new Error("Weekly workspace needs a Monday date in YYYY-MM-DD form."));
  const previous = pending.get(bot.id) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    const current = await bots.get(bot.id);
    if (!current.enabled) throw new Error("This bot is paused. Resume it before starting a weekly run.");
    const saved = current.weekWorkspaces?.[monday];
    if (saved) {
      const workspace = await paseo.workspaces.ref(saved).refresh();
      if (workspace && !workspace.archivingAt) {
        const metadata = workspace.metadata?.[BOT_METADATA_KEY];
        if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) || metadata.botId !== bot.id || metadata.week !== monday) throw new Error("Saved weekly workspace ownership does not match this bot and week. No replacement was created.");
        return saved;
      }
    }
    const workspace = await paseo.workspaces.create({ source: { kind: "directory", path: current.cwd }, title: `${current.name} · ${monday}`, background: false, metadata: { [BOT_METADATA_KEY]: { botId: current.id, week: monday } } });
    const entries = Object.entries({ ...current.weekWorkspaces, [monday]: workspace.id }).sort(([a], [b]) => b.localeCompare(a)).slice(0, 12);
    await bots.mark(current.id, { weekWorkspaces: Object.fromEntries(entries) });
    return workspace.id;
  });
  pending.set(bot.id, next);
  void next.finally(() => { if (pending.get(bot.id) === next) pending.delete(bot.id); }).catch(() => undefined);
  return next;
}

export async function startWeekRun(paseo: Paseo, bots: BotStore, bot: Bot, automation: Automation, slot: Date, at: string, agentId: string, prompt: string): Promise<{ agentId: string; workspaceId: string }> {
  const week = mondayOf(slot, automation.schedule.timezone);
  const workspaceId = await ensureWeekWorkspace(paseo, bots, bot, week);
  const current = await bots.get(bot.id);
  if (!current.enabled) throw new Error("This bot was paused before weekly tab creation.");
  const agent = await paseo.workspaces.ref(workspaceId).agents.create({ agentId, idempotencyKey: `botwise-automation:${automation.id}:${at}`, clientMessageId: `botwise-automation:${automation.id}:${at}:initial`, config: runtimeConfig(automation.runtime ?? current), title: automation.name, background: false, prompt, metadata: { [BOT_METADATA_KEY]: { botId: bot.id, automation: automation.id, automationRunAt: at } } });
  if (agent.id !== agentId) throw new Error("Weekly tab creation returned a different identity. Inspect the reserved agent; the run was not repeated.");
  return { agentId: agent.id, workspaceId };
}
