import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { BOT_METADATA_KEY, type Bot } from "../../shared/bots";
import { type Item, isOpen, OPEN_STATUSES, STATUS_NAMES } from "../../shared/items";
import { lastTurnText } from "../automation-runs";
import type { AutomationStore } from "../automations";
import type { ItemStore } from "../items";

// Only include structured facts. Task titles, prompts and notes can contain credentials.
function itemLine(label: string, rows: Item[]): string {
  const numbers = rows.slice(0, 10).map((item) => `#${item.number}`).join(", ");
  return `${label} (${rows.length}) ${numbers}${rows.length > 10 ? " …" : ""}`.trimEnd();
}

export async function reportText(bot: Bot, items: ItemStore, paseo: PluginHandlerContext["paseo"], kind: "standup" | "weekly" | "pending", now: number, automations: AutomationStore): Promise<string> {
  const all = await items.list(bot.id);
  const open = all.filter((item) => isOpen(item.status));
  const title = { standup: "Daily standup", pending: "Pending tasks", weekly: "Weekly build" }[kind];
  const lines = [`${bot.id} · ${title} · ${open.length} open`];
  const since = now - (kind === "weekly" ? 7 : 1) * 86_400_000;
  const recent = (at: string) => Date.parse(at) > since && Date.parse(at) <= now;
  if (kind !== "pending") {
    const done = all.filter((item) => item.status === "done" && item.closedAt && recent(item.closedAt));
    lines.push(itemLine(kind === "weekly" ? "Done in 7 days" : "Done in 24 hours", done));
  }
  for (const status of OPEN_STATUSES) {
    const rows = open.filter((item) => item.status === status);
    if (rows.length) lines.push(itemLine(STATUS_NAMES[status], rows));
  }
  if (kind === "weekly") {
    const rows = await automations.list(bot.id);
    const runs = rows.flatMap((automation) => automation.runs.filter((run) => recent(run.at)));
    const counts = { succeeded: 0, failed: 0, unknown: 0, launched: 0, running: 0, waiting_permission: 0, canceled: 0, skipped: 0 };
    for (const run of runs) counts[run.outcome ?? run.status]++;
    const summary = Object.entries(counts).filter(([, n]) => n).map(([key, n]) => `${n} ${key.replace("_", " for ")}`);
    lines.push([`${runs.length} retained automation runs in 7 days`, ...summary].join(", "));
    const latest = rows.filter((row) => /\bbuild\b/i.test(row.name))
      .flatMap((row) => row.runs.filter((run) => recent(run.at)).map((run) => ({ run, automation: row.id })))
      .sort((a, b) => Date.parse(b.run.at) - Date.parse(a.run.at))[0];
    const run = latest?.run;
    let result = "Build result unknown. A finished automation does not verify the build.";
    if (run?.agentId && run.turnId && run.outcome === "succeeded") {
      const agent = (await paseo.agents.ref(run.agentId).refresh())?.agent;
      const binding = agent?.metadata?.[BOT_METADATA_KEY];
      if (agent?.id === run.agentId && binding && typeof binding === "object" && !Array.isArray(binding)
        && binding.botId === bot.id && binding.automation === latest.automation && binding.automationRunAt === run.at) {
        const text = await lastTurnText(paseo, run.agentId, run.turnId);
        const verdicts = text.split("\n").map((line) => /^build:? +(passed|failed)\.?$/i.exec(line.trim())?.[1]?.toLowerCase()).filter(Boolean);
        if (verdicts.length === 1) result = `Latest build report says ${verdicts[0]}. Check the run in Paseo for details.`;
      }
    }
    lines.push(result);
  }
  return lines.join("\n");
}
