import type { Item } from "./items";

export function evidenceLabel(item: Pick<Item, "evidence">): string {
  const evidence = item.evidence;
  if (!evidence) return "Deliverable not verified";
  if (evidence.checks.some((check) => check.result === "failed")) return "Evidence includes failed checks";
  if (!evidence.checks.length || evidence.checks.some((check) => check.result === "not_checked")) return "Evidence incomplete";
  return evidence.source === "owner" ? "Owner-confirmed evidence" : "Bot-reported evidence; not independently verified";
}
