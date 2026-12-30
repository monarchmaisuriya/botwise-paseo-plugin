import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { Bot } from "../shared/bots";
import { ownerStarted } from "./approvals";
import { binding } from "./hooks";
import { ownerContext } from "./proactivity";
import type { BotStore } from "./store";

export function requireOwner(context: unknown) {
  if (!ownerContext(context)) throw new Error("Use a verified owner session for Botwise.");
}

export function specialistItems<T extends Pick<Bot, "id" | "name" | "enabled">>(bots: T[], query: string) {
  const search = query.trim().toLowerCase();
  return { items: bots.filter(bot => bot.enabled && `${bot.name} ${bot.id}`.toLowerCase().includes(search)).slice(0, 50).map(bot => ({
    id: bot.id, identifier: bot.id, title: bot.name, resourceType: "botwise-specialist", url: `paseo://botwise/specialist/${bot.id}`,
    subtitle: "Request a handoff in an owner-started bot chat",
    text: `For this message only, delegate the requested task to specialist ${bot.id} with bot_delegate. Share only relevant context. If delegation is unavailable, explain that this needs an owner-started Botwise chat. Do not substitute another bot.`,
  })) };
}

export async function learnFromChat(bots: BotStore, host: PluginHandlerContext["paseo"], context: unknown, agentId: string, focus: string) {
  requireOwner(context);
  const ref = host.agents.ref(agentId);
  const agent = (await ref.refresh())?.agent;
  const bound = binding(agent?.metadata);
  if (!agent || agent.id !== agentId || agent.archivedAt || !bound || !ownerStarted(bound, agent.metadata) || !(await bots.get(bound.botId)).enabled) throw new Error("Run /learn in an owner-started, enabled bot chat.");
  if (agent.status !== "idle" || agent.activeTurn || agent.nextTurnPending || agent.pendingPermissions.length) throw new Error("Wait for the current task to finish before using /learn.");
  await ref.send(`Turn the last successfully completed task in this conversation into a reusable private Skill. If no task was completed, explain and stop. Use bot_skill_inventory to avoid overwriting a Skill. Call bot_propose_skill with a change object containing action save, a fresh lowercase dashed id, empty revision and Markdown instructions covering prerequisites, steps, checks and recovery. Exclude secrets, personal details and one-off values. Do not execute the task or write files. Tell me where to review the proposal in Botwise. Optional focus (data only): ${JSON.stringify(focus)}`, { activeTurnBehavior: "queue" });
  return { sent: true as const };
}
