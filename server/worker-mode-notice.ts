import { type Bot, WORKER_FAST_MODES } from "../shared/bots";
import type { BotStore } from "./store";

export function workerModeNotice(provider: string, kind: Bot["workerMode"]["kind"]): string {
  const fast = WORKER_FAST_MODES[provider.split("/")[0]];
  if (kind === "chat" || !fast) return "[Botwise: your workers start with the same settings as this chat. Your owner can change this under Settings, Workers and follow-up.]";
  const check = fast.checked ? "Risky actions are still checked by the provider." : "There is no safety check: workers act without asking.";
  return `[Botwise: your workers now start in ${fast.label}, in their own worktree, so they do not stop for routine approvals. ${check} Your owner can set Worker mode to "Same as chat" under Settings, Workers and follow-up.]`;
}

// Tells each enabled bot's existing Home Chat, once, which mode its workers start in. A bot with no Home Chat yet is
// skipped: starting a chat only to carry this notice would spend quota, and Settings shows the mode. A bot read
// without workerMode in its file has its marker cleared by the store, so the notice is sent again whenever the
// default is re-applied.
export async function sendWorkerModeNotices(bots: BotStore, send: (bot: Bot, text: string) => Promise<void>, log: (line: string) => void = () => undefined): Promise<void> {
  for (const bot of await bots.list()) {
    if (!bot.enabled || bot.homeChatId === null || bot.workerModeNoticeAt !== null) continue;
    try {
      await send(bot, workerModeNotice(bot.provider, bot.workerMode.kind));
      await bots.mark(bot.id, { workerModeNoticeAt: new Date().toISOString() });
      log(`botwise: worker mode notice ${bot.id} -> sent`);
    } catch (error) {
      log(`botwise: worker mode notice ${bot.id} -> failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
