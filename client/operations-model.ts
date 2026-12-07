export type OperationDestination = "inbox" | "runs" | "workflows" | "bots";
export function orderedOperationTabs(): OperationDestination[] { return ["inbox", "runs", "workflows", "bots"]; }
export function operationDestination(value: string | undefined): OperationDestination {
  return value === "runs" || value === "workflows" || value === "bots" ? value : "inbox";
}
export function operationLabel(value: string): string {
  const labels: Record<string, string> = { unknown: "Inspect execution", needs_input: "Needs your decision", running: "Working", paused: "Paused", succeeded: "Execution finished", failed: "Failed", canceled: "Canceled", skipped: "Skipped" };
  return labels[value] ?? value;
}
