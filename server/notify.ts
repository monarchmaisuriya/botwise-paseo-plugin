import type { PluginHookAgent, PluginNotifications } from "@getpaseo/plugin/server";
import { binding } from "./hooks";

export type NotifyReason = "permission" | "error";

// Paseo notifies for foreground agents itself and stays quiet for background ones, which report to their
// creator. A background bot conversation (for example a Hub run with `background: true`) would then wait
// unseen, so Botwise sends one notification for it; foreground agents are left to Paseo to avoid duplicates.
export async function notifyIfBackground(notifications: PluginNotifications, agent: PluginHookAgent, reason: NotifyReason, log: (line: string) => void): Promise<void> {
  if (!agent.background) return;
  const bound = binding(agent.metadata);
  if (!bound) return;
  const chat = agent.title?.trim() || "A bot conversation";
  const result = await notifications
    .send({
      title: reason === "permission" ? `${chat} needs your approval` : `${chat} stopped with an error`,
      body: reason === "permission" ? "A background bot conversation is waiting. Open it to answer." : "A background bot conversation failed. Open it to see why.",
      key: `${agent.id}:${reason}`,
      open: { type: "screen", screenId: "bot", params: { botId: bound.botId } },
    })
    .catch((error: unknown) => ({ status: `failed: ${error instanceof Error ? error.message : String(error)}` }));
  log(`botwise: notified ${agent.id} ${reason} -> ${result.status}`);
}

// A notification about a bot's own work (an item that needs the owner, a finished item, a run that failed),
// opening the bot. Paseo knows nothing of items, so these come only from Botwise.
export async function notifyItem(notifications: PluginNotifications, bot: { id: string; name: string }, title: string, body: string, key: string, log: (line: string) => void): Promise<void> {
  const result = await notifications
    .send({ title: `${bot.name}: ${title}`.slice(0, 160), body: body.slice(0, 500), key: `${bot.id}:${key}`.slice(0, 128), open: { type: "screen", screenId: "bot", params: { botId: bot.id } } })
    .catch((error: unknown) => ({ status: `failed: ${error instanceof Error ? error.message : String(error)}` }));
  log(`botwise: notified ${bot.id} ${key} -> ${result.status}`);
}
