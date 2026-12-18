import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { botIdSchema } from "../shared/bots";
import type { Proposal } from "../shared/workflows";
import type { SlackAction } from "./connectors/slack";
import { respondToRequest } from "./permissions";

type Paseo = PluginHandlerContext["paseo"];
export type SlackActionDeps = {
  dmUser(userId: string, text: string): Promise<void>;
  settle(channel: string, ts: string, text: string): Promise<void>;
  proposals(botId: string): Promise<Proposal[]>;
  decide(paseo: Paseo, botId: string, id: string, action: "approve" | "reject"): Promise<Proposal>;
  answered(paseo: Paseo): void;
  log(line: string): void;
};

const WORKSPACE = /^ws:(approve|deny):([^:]+):([0-9a-f]{16})$/;
const PERMISSION = /^perm:(allow|deny):([^:]+):(.+)$/;

// A Slack button click. Only the connected owner's clicks change anything: Slack's own user field is compared with the
// owner Botwise stored when Slack was connected, never anything in the message. Each click is answered by replacing
// the message, so its buttons cannot be pressed again.
export async function handleSlackAction(action: SlackAction & { fromOwner: boolean }, paseo: Paseo | null, deps: SlackActionDeps): Promise<void> {
  const workspace = WORKSPACE.exec(action.value);
  const permission = PERMISSION.exec(action.value);
  if (!workspace && !permission) return;
  if (!action.fromOwner) {
    deps.log(`botwise: slack button ${action.value.split(":")[0]} pressed by someone other than the owner; nothing changed`);
    await deps.dmUser(action.userId, "Only the owner can answer this.");
    return;
  }
  if (!paseo) throw new Error("Paseo is not connected yet; answer in Paseo instead.");
  const settle = (text: string) => (action.channel && action.ts ? deps.settle(action.channel, action.ts, text) : Promise.resolve());
  if (workspace) {
    const [, choice, botId, id] = workspace as unknown as [string, "approve" | "deny", string, string];
    if (!botIdSchema.safeParse(botId).success) return;
    const before = (await deps.proposals(botId)).find((row) => row.id === id);
    if (!before || before.change.kind !== "workspace") return settle("This request no longer exists.");
    if (before.state !== "pending") return settle(`Already answered: ${before.state}.${before.result ? ` ${before.result}` : ""}`);
    const after = await deps.decide(paseo, botId, id, choice === "approve" ? "approve" : "reject");
    return settle(after.state === "applied" ? `Approved. ${after.result ?? ""}` : after.state === "rejected" ? `Denied: ${before.title}.` : after.state === "uncertain" ? `Approved, but not confirmed: ${after.result ?? ""}` : `Already answered: ${after.state}.`);
  }
  const [, behavior, agentId, requestId] = permission as unknown as [string, "allow" | "deny", string, string];
  try {
    await respondToRequest(paseo.agents.ref(agentId), { requestId, behavior });
  } catch (error) {
    return settle(error instanceof Error ? error.message : String(error));
  }
  deps.log(`botwise: answered ${requestId} on ${agentId} (${behavior}) from Slack`);
  deps.answered(paseo);
  await settle(behavior === "allow" ? "Allowed." : "Denied.");
}
