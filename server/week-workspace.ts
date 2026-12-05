import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { BOT_METADATA_KEY, type Bot } from "../shared/bots";
import type { Automation } from "../shared/items";
import { inZone } from "./cron";
import { runtimeConfig } from "./providers";
import type { BotStore } from "./store";
import { AutomationFolderError, resolveFolder } from "./automation-folder";

type Paseo = PluginHandlerContext["paseo"];
const pending = new Map<string, Promise<unknown>>();

export function mondayOf(slot: Date, timezone = Intl.DateTimeFormat().resolvedOptions().timeZone): string {
  if (!Number.isFinite(slot.getTime())) throw new Error("Weekly workspace needs a valid run date.");
  const day = inZone(slot, timezone);
  const monday = new Date(Date.UTC(day.year, day.month - 1, day.day - (day.weekday + 6) % 7));
  return monday.toISOString().slice(0, 10);
}

function checkOwnership(workspace: { metadata?: Record<string, unknown> | null }, botId: string, monday: string, folder?: string | null): void {
  const metadata = workspace.metadata?.[BOT_METADATA_KEY];
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) || !("botId" in metadata) || metadata.botId !== botId || !("week" in metadata) || metadata.week !== monday || (folder != null && (!("folder" in metadata) || metadata.folder !== folder))) {
    const ErrorType = folder == null ? Error : AutomationFolderError;
    throw new ErrorType("Saved weekly workspace ownership does not match this bot, week, and folder. No replacement was created.");
  }
}

async function checkDirectory(directory: string | null | undefined, target: string): Promise<void> {
  if (!directory || await resolveFolder(directory) !== target) throw new AutomationFolderError("Weekly workspace directory does not match the automation folder. Nothing was started.");
}

async function currentDirectory(current: Bot, bot: Bot, folder?: string | null, expected?: string): Promise<string> {
  if (current.cwd !== bot.cwd) throw new AutomationFolderError("Bot working folder changed before weekly run creation. Nothing was started.");
  const target = await resolveFolder(current.cwd, folder);
  if (expected !== undefined && target !== expected) throw new AutomationFolderError("Automation folder changed before weekly run creation. Nothing was started.");
  return target;
}

export function ensureWeekWorkspace(paseo: Paseo, bots: BotStore, bot: Bot, monday: string, folder?: string | null, resolvedCwd?: string): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(monday)) return Promise.reject(new Error("Weekly workspace needs a Monday date in YYYY-MM-DD form."));
  const previous = pending.get(bot.id) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    const current = await bots.get(bot.id);
    if (!current.enabled) throw new Error("This bot is paused. Resume it before starting a weekly run.");
    const target = await currentDirectory(current, bot, folder, resolvedCwd);
    const saved = folder == null ? current.weekWorkspaces?.[monday] : current.folderWeekWorkspaces?.[folder]?.[monday];
    if (saved) {
      const workspace = await paseo.workspaces.ref(saved).refresh();
      if (workspace && !workspace.archivingAt) {
        checkOwnership(workspace, bot.id, monday, folder);
        if (folder != null) await checkDirectory(workspace.workspaceDirectory, target);
        return saved;
      }
    }
    const workspace = await paseo.workspaces.create({ source: { kind: "directory", path: folder == null ? current.cwd : target }, title: folder == null ? `${current.name} · ${monday}` : `${current.name} · ${folder} · ${monday}`, background: true, metadata: { [BOT_METADATA_KEY]: { botId: current.id, week: monday, ...(folder == null ? {} : { folder }) } } });
    if (folder != null) {
      const created = await paseo.workspaces.ref(workspace.id).refresh();
      if (!created || created.archivingAt) throw new AutomationFolderError("New weekly workspace is unavailable. Nothing was started.");
      checkOwnership(created, current.id, monday, folder);
      await checkDirectory(created.workspaceDirectory, target);
    }
    const weeks = folder == null ? current.weekWorkspaces : current.folderWeekWorkspaces?.[folder];
    const entries = Object.entries({ ...weeks, [monday]: workspace.id }).sort(([a], [b]) => b.localeCompare(a)).slice(0, 12);
    await bots.mark(current.id, folder == null ? { weekWorkspaces: Object.fromEntries(entries) } : { folderWeekWorkspaces: { ...current.folderWeekWorkspaces, [folder]: Object.fromEntries(entries) } });
    return workspace.id;
  });
  pending.set(bot.id, next);
  void next.finally(() => { if (pending.get(bot.id) === next) pending.delete(bot.id); }).catch(() => undefined);
  return next;
}

export async function startWeekRun(paseo: Paseo, bots: BotStore, bot: Bot, automation: Automation, slot: Date, at: string, agentId: string, prompt: string, resolvedCwd?: string): Promise<{ agentId: string; workspaceId: string }> {
  const week = mondayOf(slot, automation.schedule.timezone);
  const target = resolvedCwd ?? await resolveFolder(bot.cwd, automation.folder);
  const workspaceId = await ensureWeekWorkspace(paseo, bots, bot, week, automation.folder, target);
  const current = await bots.get(bot.id);
  if (!current.enabled) throw new Error("This bot was paused before weekly tab creation.");
  await currentDirectory(current, bot, automation.folder, target);
  if (automation.folder != null) {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    if (!workspace || workspace.archivingAt) throw new AutomationFolderError("Weekly workspace is unavailable. Nothing was started.");
    checkOwnership(workspace, current.id, week, automation.folder);
    await checkDirectory(workspace.workspaceDirectory, target);
  }
  const agent = await paseo.workspaces.ref(workspaceId).agents.create({ agentId, idempotencyKey: `botwise-automation:${automation.id}:${at}`, clientMessageId: `botwise-automation:${automation.id}:${at}:initial`, config: runtimeConfig(automation.runtime ?? current), title: automation.name, background: false, prompt, metadata: { [BOT_METADATA_KEY]: { botId: bot.id, automation: automation.id, automationRunAt: at } } });
  if (agent.id !== agentId) throw new Error("Weekly tab creation returned a different identity. Inspect the reserved agent; the run was not repeated.");
  return { agentId: agent.id, workspaceId };
}
