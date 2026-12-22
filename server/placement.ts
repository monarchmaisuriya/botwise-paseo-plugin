import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { realpath } from "node:fs/promises";
import { BOT_METADATA_KEY, type Bot } from "../shared/bots";
import type { Automation } from "../shared/items";
import { AutomationFolderError } from "./automation-folder";
import type { BotStore } from "./store";

// Where every chat Botwise creates lives. Each kind gets a hidden workspace (absent from Paseo's workspace sidebar)
// and opens as a visible tab inside it, so the Botwise sidebar is the one place to reach it.

type Paseo = PluginHandlerContext["paseo"];
type Log = (line: string) => void;

// Workspace creation is serialized per bot, so two runs at once never make two workspaces for one key.
const pending = new Map<string, Promise<unknown>>();

function serialized<T>(botId: string, work: () => Promise<T>): Promise<T> {
  const previous = pending.get(botId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(work);
  pending.set(botId, next);
  void next.finally(() => { if (pending.get(botId) === next) pending.delete(botId); }).catch(() => undefined);
  return next;
}

function ownedBy(workspace: { metadata?: Record<string, unknown> | null }, botId: string, key: string, value: string | boolean): boolean {
  const metadata = workspace.metadata?.[BOT_METADATA_KEY];
  return !!metadata && typeof metadata === "object" && !Array.isArray(metadata) && Reflect.get(metadata, "botId") === botId && Reflect.get(metadata, key) === value;
}

// Compares two folders by their resolved paths. A folder that cannot be resolved is compared as written; creating a
// workspace in it then fails in Paseo, which reports the missing folder.
async function sameDirectory(directory: string | null | undefined, target: string): Promise<boolean> {
  if (!directory) return false;
  const resolve = (path: string) => realpath(path).catch(() => path);
  return (await resolve(directory)) === (await resolve(target));
}

// The hidden workspace an "Its own workspace" automation opens each run in. A saved workspace another owner claims
// refuses the run (nothing is created); one that is gone, archived or in another folder is replaced, and the old one
// keeps its tabs.
export function automationWorkspace(paseo: Paseo, bots: BotStore, bot: Bot, automation: Pick<Automation, "id" | "name">, cwd: string, log: Log = () => undefined): Promise<string> {
  return serialized(bot.id, async () => {
    const current = await bots.get(bot.id);
    if (!current.enabled) throw new Error("This bot is paused. Resume it before starting a run.");
    const saved = current.automationWorkspaces?.[automation.id];
    if (saved) {
      const workspace = await paseo.workspaces.ref(saved).refresh();
      if (workspace && !workspace.archivingAt) {
        if (!ownedBy(workspace, current.id, "automation", automation.id)) throw new AutomationFolderError(`Saved workspace ${saved} for "${automation.name}" is not marked as this bot's workspace for this automation. Nothing was started.`);
        if (await sameDirectory(workspace.workspaceDirectory, cwd)) return saved;
      }
    }
    const created = await paseo.workspaces.create({ source: { kind: "directory", path: cwd }, title: `${current.name} · ${automation.name}`, background: true, metadata: { [BOT_METADATA_KEY]: { botId: current.id, automation: automation.id } } });
    await bots.setAutomationWorkspace(current.id, automation.id, created.id);
    log(`botwise: automation_workspace_created bot=${current.id} automation=${automation.id} workspace=${created.id}`);
    return created.id;
  });
}

// The hidden workspace that holds a bot's other chats: started in Botwise, from Slack or GitHub threads, or delegated
// to it. A paused bot is not refused here; callers that must refuse it already do.
export function botChatsWorkspace(paseo: Paseo, bots: BotStore, bot: Bot): Promise<string> {
  return serialized(bot.id, async () => {
    const current = await bots.get(bot.id);
    const cwd = current.cwd;
    const saved = current.chatsWorkspaceId;
    if (saved) {
      const workspace = await paseo.workspaces.ref(saved).refresh();
      if (workspace && !workspace.archivingAt) {
        if (!ownedBy(workspace, current.id, "chats", true)) throw new Error(`Saved chats workspace ${saved} for ${current.name} is not marked as this bot's. Nothing was started. To start a new one, remove "chatsWorkspaceId" from ${current.id}/bot.json in the Botwise data folder.`);
        if (await sameDirectory(workspace.workspaceDirectory, cwd)) return saved;
      }
    }
    const created = await paseo.workspaces.create({ source: { kind: "directory", path: cwd }, title: `${current.name} · Chats`, background: true, metadata: { [BOT_METADATA_KEY]: { botId: current.id, chats: true } } });
    await bots.mark(current.id, { chatsWorkspaceId: created.id });
    return created.id;
  });
}

// A worker's own hidden worktree workspace, so its branch lives in a separate checkout and its tab opens only from
// Botwise.
export async function workerWorkspace(paseo: Paseo, bot: Pick<Bot, "id" | "name">, row: { id: string; cwd: string; branch: string; base: string | null }): Promise<string> {
  const created = await paseo.workspaces.create({ source: { kind: "worktree", cwd: row.cwd, action: "branch-off", branchName: row.branch, ...(row.base ? { baseBranch: row.base } : {}) }, title: `${bot.name} · ${row.branch}`, background: true, metadata: { [BOT_METADATA_KEY]: { botId: bot.id, worker: row.id } } });
  return created.id;
}
