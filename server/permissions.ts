import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { type ApprovalRules, ownerStarted, shellCommand } from "./approvals";
import { isAnswerable } from "./conversations";
import { binding, boundBotId } from "./hooks";

type PaseoApi = PluginHandlerContext["paseo"];
type Handle = Pick<ReturnType<PaseoApi["agents"]["ref"]>, "refresh" | "metadata" | "pendingPermissions" | "respondToPermission" | "cwd">;

export type RespondInput = { requestId: string; behavior: "allow" | "deny"; actionId?: string };

// Answers one pending approval for a bot conversation. Reads the agent fresh first, so a request answered
// elsewhere (in the chat, on another device) is reported as such instead of failing inside the SDK.
// Only requests the card shows in full are answered here (see isAnswerable); the rest go to the chat.
export async function respondToRequest(handle: Handle, { requestId, behavior, actionId }: RespondInput): Promise<void> {
  const refreshed = await handle.refresh();
  if (!refreshed) throw new Error("Could not read this conversation. Open it in Paseo and answer there.");
  if (!boundBotId(handle.metadata ?? undefined)) throw new Error("This conversation does not belong to a bot.");
  const request = handle.pendingPermissions?.find((pending) => pending.id === requestId);
  if (!request) throw new Error("Already answered. The list is refreshing.");
  if (!isAnswerable(request)) throw new Error("Botwise cannot show everything this request covers. Answer it in the chat.");
  if (actionId !== undefined) {
    const action = request.actions?.find((candidate) => candidate.id === actionId);
    if (!action) throw new Error("That choice is no longer offered. Open the chat to answer.");
    if (action.behavior !== behavior) throw new Error("That choice does not match the answer.");
  }
  await handle.respondToPermission({ requestId, response: { behavior, ...(actionId ? { selectedActionId: actionId } : {}) } });
}

// Always allow: saves the exact command and folder the live request shows, for the bot that owns the chat, then
// allows this request. Read fresh, so the rule is the command the owner saw, never one sent by the client.
export async function rememberRequest(handle: Handle, rules: ApprovalRules, requestId: string): Promise<void> {
  const refreshed = await handle.refresh();
  if (!refreshed) throw new Error("Could not read this conversation. Open it in Paseo and answer there.");
  const bound = binding(handle.metadata ?? undefined);
  if (!bound) throw new Error("This conversation does not belong to a bot.");
  if (!ownerStarted(bound, handle.metadata)) throw new Error("Only chats you started can remember commands; this one runs on text you did not write. Allow this one request instead.");
  const request = handle.pendingPermissions?.find((pending) => pending.id === requestId);
  if (!request) throw new Error("Already answered. The list is refreshing.");
  if (!isAnswerable(request)) throw new Error("Botwise cannot show everything this request covers. Answer it in the chat.");
  const shell = shellCommand(request, handle.cwd ?? "");
  if (!shell) throw new Error("Only shell commands can be remembered.");
  await rules.add(bound.botId, shell.command, shell.cwd, new Date(), { tool: shell.tool, input: shell.input });
  await handle.respondToPermission({ requestId, response: { behavior: "allow" } });
}
