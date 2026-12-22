import { isSupportedProvider } from "../shared/bots";
import type { Automation } from "../shared/items";
import { webhookPrompt } from "./webhooks";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// A run's tab title and first visible message: the automation's name and the run's time in its own timezone.
type Named = { name: string; schedule: Pick<Automation["schedule"], "timezone"> };

export function runLabel(automation: Named, slot: Date): string {
  const timeZone = automation.schedule.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(slot).map((part) => [part.type, part.value]));
  return `${automation.name} · ${MONTHS[Number(parts.month) - 1]} ${Number(parts.day)}, ${parts.hour}:${parts.minute}`;
}

// What a non-Home run is sent. The owner's task goes into config.systemPrompt, which every supported provider adds to
// its own instructions and keeps for the life of the chat, so the chat shows only the label. Because that text stays,
// the order to act is tied to the label, so a later follow-up in an old tab does not redo the task. A webhook body is
// outside text and stays in the visible message, labeled as data. A provider outside the supported list keeps the
// task visible, as before.
export function runMessage(automation: Named & Pick<Automation, "prompt">, slot: Date, provider: string, webhookBody: string | null): { prompt: string; systemPrompt?: string } {
  const label = runLabel(automation, slot);
  if (!isSupportedProvider(provider)) return { prompt: `${label}\n${webhookBody !== null ? webhookPrompt(automation.prompt, webhookBody) : automation.prompt}` };
  const systemPrompt = `This chat was started as a scheduled run of "${automation.name}" at ${label.slice(automation.name.length + 3)}. Its task was:\n${automation.prompt}\n\nThe first message of this chat is the run label "${label}". When you receive that label, do the task above now. Later messages are follow-ups from your owner: answer them, and do not redo the task unless asked.`;
  const prompt = webhookBody !== null ? `${label}\n\n${webhookPrompt("", webhookBody).trimStart()}` : label;
  return { prompt, systemPrompt };
}
