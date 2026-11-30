import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { isAnswerable } from "./conversations";
import { boundBotId } from "./hooks";

type PaseoApi = PluginHandlerContext["paseo"];
type Handle = Pick<ReturnType<PaseoApi["agents"]["ref"]>, "refresh" | "metadata" | "pendingPermissions" | "respondToPermission">;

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
