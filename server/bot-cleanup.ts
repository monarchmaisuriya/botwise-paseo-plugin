import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { botIdSchema } from "../shared/bots";
import { boundBotId } from "./hooks";
import type { BotStore } from "./store";

type Paseo = PluginHandlerContext["paseo"];
type CleanupResult = { archivedAgentIds: string[]; archivedWorkspaceIds: string[]; leftOpen: { id: string; kind: string; reason?: string }[]; failures: string[] };
let pending: Promise<unknown> = Promise.resolve();
const closingWorkspaces = new Set<string>();
const workspaceAdmissions = new Map<string, number>();
const deletingBots = new Set<string>();
export function checkWorkspaceAdmission(workspaceId: string | null): void {
  if (!workspaceId) return;
  if (closingWorkspaces.has(workspaceId)) throw new Error("This workspace is being archived after bot deletion. Open a different workspace.");
  // Admission can still be preparing when directory snapshots are read. Retain its workspace.
  workspaceAdmissions.set(workspaceId, (workspaceAdmissions.get(workspaceId) ?? 0) + 1);
}
export function finishWorkspaceAdmission(workspaceId: string | null): void {
  if (!workspaceId) return;
  const count = workspaceAdmissions.get(workspaceId) ?? 0;
  if (count <= 1) workspaceAdmissions.delete(workspaceId);
  else workspaceAdmissions.set(workspaceId, count - 1);
}
export function checkBotCreation(botId: string): void {
  if (deletingBots.has(botId)) throw new Error("This bot is being deleted. No new chats can be started.");
}
function serialize<T>(action: () => Promise<T>): Promise<T> {
  const next = pending.then(action, action);
  pending = next;
  return next;
}

export async function allAgents(paseo: Paseo) {
  const agents: Awaited<ReturnType<Paseo["agents"]["list"]>>["entries"][number]["agent"][] = [];
  let cursor: string | undefined;
  const cursors = new Set<string>();
  for (;;) {
    const page = await paseo.agents.list({ filter: { includeArchived: true, includeBackground: true }, page: { limit: 200, cursor } });
    agents.push(...page.entries.map(({ agent }) => agent));
    if (!page.pageInfo.hasMore) return agents;
    const next = page.pageInfo.nextCursor;
    if (!next || cursors.has(next)) throw new Error("Agent scan did not return a new page cursor; cleanup stopped before archiving.");
    cursors.add(next); cursor = next;
  }
}

export async function allWorkspaces(paseo: Paseo) {
  const workspaces: Awaited<ReturnType<Paseo["workspaces"]["list"]>>["entries"] = [];
  let cursor: string | undefined;
  const cursors = new Set<string>();
  for (;;) {
    const page = await paseo.workspaces.list({ filter: { includeBackground: true }, page: { limit: 200, cursor } });
    workspaces.push(...page.entries);
    if (!page.pageInfo.hasMore) return workspaces;
    const next = page.pageInfo.nextCursor;
    if (!next || cursors.has(next)) throw new Error("Workspace scan did not return a new page cursor.");
    cursors.add(next); cursor = next;
  }
}

async function archive(paseo: Paseo, botIds: string[], stopOnFailure: boolean): Promise<CleanupResult> {
  const result: CleanupResult = { archivedAgentIds: [], archivedWorkspaceIds: [], leftOpen: [], failures: [] };
  if (!botIds.length) return result;
  const ids = new Set(botIds);
  const fail = (message: string) => {
    result.failures.push(message);
    if (stopOnFailure) throw new Error(`${result.archivedAgentIds.length} chats archived before the error: ${message}`);
  };
  const agents = await allAgents(paseo);
  const selected = agents.filter((agent) => ids.has(boundBotId(agent.metadata) ?? ""));
  // Parent archive cascades across workspaces. Refuse unrelated descendants before any mutation.
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const unsafe = new Set<string>();
  for (const agent of agents.filter((agent) => !agent.archivedAt && !ids.has(boundBotId(agent.metadata) ?? ""))) {
    let parent: string | undefined = agent.labels?.["paseo.parent-agent-id"]?.trim();
    const seen = new Set<string>();
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      if (ids.has(boundBotId(byId.get(parent)?.metadata) ?? "")) unsafe.add(parent);
      parent = byId.get(parent)?.labels?.["paseo.parent-agent-id"]?.trim();
    }
  }
  for (const id of unsafe) fail(`Chat ${id} has an unrelated descendant; archive it manually without affecting that descendant.`);
  for (const agent of selected) {
    if (agent.archivedAt || unsafe.has(agent.id)) continue;
    try { await paseo.agents.ref(agent.id).archive(); result.archivedAgentIds.push(agent.id); console.log(`botwise: archived chat ${agent.id} for deleted bot ${boundBotId(agent.metadata)}`); }
    catch (error) { fail(`Chat ${agent.id}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  const workspaces = await allWorkspaces(paseo);
  for (const workspace of workspaces) {
    const members = agents.filter((agent) => agent.workspaceId === workspace.id);
    const metadata = workspace.metadata?.botwise;
    // A workspace Botwise created for the bot: a weekly one (before 0.29.0), an automation's, its chats', or a worker's.
    const ownedByBot = metadata !== null && typeof metadata === "object" && !Array.isArray(metadata) && typeof metadata.botId === "string" && ids.has(metadata.botId) && ((typeof metadata.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(metadata.week)) || typeof metadata.automation === "string" || metadata.chats === true || typeof metadata.worker === "string");
    if (!ownedByBot && !members.some((agent) => ids.has(boundBotId(agent.metadata) ?? ""))) continue;
    if (workspace.workspaceKind !== "directory" || members.some((agent) => !ids.has(boundBotId(agent.metadata) ?? ""))) {
      result.leftOpen.push({ id: workspace.id, kind: workspace.workspaceKind }); continue;
    }
    try {
      closingWorkspaces.add(workspace.id);
      const current = (await allAgents(paseo)).filter((agent) => agent.workspaceId === workspace.id);
      const terminals = await paseo.terminals.list({ workspaceId: workspace.id });
      if (workspaceAdmissions.has(workspace.id) || (!ownedByBot && !current.length) || current.some((agent) => !ids.has(boundBotId(agent.metadata) ?? "") || (!agent.archivedAt && unsafe.has(agent.id))) || terminals.entries.length || current.some((agent) => !agent.archivedAt)) {
        result.leftOpen.push({ id: workspace.id, kind: workspace.workspaceKind }); continue;
      }
      const archived = await paseo.workspaces.archive(workspace.id);
      // Paseo's archive checks (uncommitted work, running agents, plugin warnings) block it without
      // changing anything. Cleanup never forces: the workspace stays open with Paseo's reasons.
      if (!archived.error && !archived.archivedAt && archived.warnings?.length) {
        result.leftOpen.push({ id: workspace.id, kind: workspace.workspaceKind, reason: archived.warnings.map((warning) => warning.message).join(" ") }); continue;
      }
      if (archived.error || !archived.archivedAt) throw new Error(archived.error ?? "Workspace was not archived.");
      result.archivedWorkspaceIds.push(workspace.id);
    } catch (error) { fail(`Workspace ${workspace.id}: ${error instanceof Error ? error.message : String(error)}`); }
    finally { closingWorkspaces.delete(workspace.id); }
  }
  console.log(`botwise: chat cleanup for ${botIds.join(",")}: agents ${result.archivedAgentIds.join(",")}, workspaces ${result.archivedWorkspaceIds.join(",")}, left open ${result.leftOpen.map((row) => row.id).join(",")}, failures ${result.failures.length}`);
  return result;
}

export function archiveFor(paseo: Paseo, ids: string[], options: { stopOnFailure: boolean }): Promise<CleanupResult> {
  return serialize(() => archive(paseo, ids, options.stopOnFailure));
}

export async function deletedBotIds(root: string): Promise<string[]> {
  let entries;
  try { entries = await readdir(join(root, "trash"), { withFileTypes: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  const ids = new Set<string>();
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const match = /^(.*)-\d{8}T\d{6}Z$/.exec(entry.name);
    if (!match || !botIdSchema.safeParse(match[1]).success) continue;
    try { await stat(join(root, "bots", match[1])); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") { ids.add(match[1]); continue; } throw error; }
  }
  return [...ids].sort();
}

export function deleteBot(paseo: Paseo, bots: BotStore, id: string) {
  return serialize(async () => {
    await bots.get(id);
    deletingBots.add(id);
    try {
      let first: CleanupResult;
      try { first = await archive(paseo, [id], true); }
      catch (error) { throw new Error(`Nothing moved to trash. ${error instanceof Error ? error.message : String(error)}`); }
      const trashedTo = await bots.remove(id);
      let second: CleanupResult;
      try { second = await archive(paseo, [id], false); }
      catch (error) { second = { archivedAgentIds: [], archivedWorkspaceIds: [], leftOpen: [], failures: [`Final cleanup scan failed: ${error instanceof Error ? error.message : String(error)}`] }; }
      const archivedWorkspaces = new Set(second.archivedWorkspaceIds);
      const left = [...new Map([...first.leftOpen, ...second.leftOpen].filter((row) => !archivedWorkspaces.has(row.id)).map((row) => [row.id, row])).values()];
      const warning = [...second.failures, ...(left.length ? [`${left.length} workspaces left open to protect shared resources or checkouts: ${left.map((row) => `${row.id} (${row.kind}${row.reason ? `: ${row.reason}` : ""})`).join(", ")}`] : [])].join(" ") || null;
      return { trashedTo, archived: first.archivedAgentIds.length + second.archivedAgentIds.length, leftOpen: left.length, warning };
    } finally { deletingBots.delete(id); }
  });
}

export async function cleanupLateCreation(paseo: Paseo, bots: BotStore, agent: { metadata: Record<string, unknown> }): Promise<void> {
  const id = boundBotId(agent.metadata as never);
  if (!id || !(await deletedBotIds(bots.root)).includes(id)) return;
  const result = await archiveFor(paseo, [id], { stopOnFailure: false });
  if (result.failures.length) throw new Error(result.failures.join(" "));
}

export function startupCleanup(getStore: () => Promise<BotStore>, report: (message: string) => Promise<void>) {
  let started = false;
  return (paseo: Paseo): Promise<void> => {
    if (started) return Promise.resolve();
    started = true;
    return serialize(async () => {
      const bots = await getStore();
      const ids = await deletedBotIds(bots.root);
      if (!ids.length) return;
      const result = await archive(paseo, ids, false);
      if (result.failures.length || result.leftOpen.length) await report(`Deleted-bot cleanup: ${result.failures.join(" ")} ${result.leftOpen.length} protected workspaces left open.`);
    }).catch(async (error) => { await report(`Deleted-bot cleanup failed: ${error instanceof Error ? error.message : String(error)}`); });
  };
}
