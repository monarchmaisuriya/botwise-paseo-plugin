import type { Proposal } from "../shared/workflows";

export type PreviewField = { label: string; value: string };
export function proposalPreview(change: Proposal["change"]): PreviewField[] {
  if (change.kind === "profile") return Object.entries(change.change).map(([key, value]) => ({ label: key === "soul" ? "Instructions" : key === "name" ? "Name" : "Purpose", value: value ?? "" }));
  if (change.kind === "skill") {
    const input = change.change;
    return [{ label: "Skill", value: input.id }, { label: "Action", value: input.action }, ...(input.action === "save" ? [{ label: "Workflow", value: input.text }] : input.action === "toggle" ? [{ label: "Availability", value: input.enabled ? "Enabled" : "Disabled" }] : [])];
  }
  if (change.kind === "create-bot") return [
    { label: "Name", value: change.input.name }, { label: "Purpose", value: change.input.purpose },
    { label: "Runtime & permissions", value: JSON.stringify({ provider: change.input.provider, model: change.input.model, mode: change.input.modeId, thinking: change.input.thinkingOptionId, options: change.input.providerOptions }, null, 2) },
    { label: "Working folder", value: change.input.cwd || "New private home folder" },
  ];
  if (change.kind === "workspace") return [
    { label: "Project", value: change.projectName }, { label: "Where", value: change.isolation === "worktree" ? `New branch ${change.branch}${change.base ? ` from ${change.base}` : ""}` : "The project's own folder" },
    { label: "Title", value: change.title }, { label: "First prompt", value: change.prompt }, { label: "Asked from", value: change.thread },
  ];
  if (change.kind === "automation") return [{ label: "Automation", value: change.id }, { label: "Action", value: change.action }];
  return [{ label: "Name", value: change.name }, { label: "Task", value: change.prompt }, { label: "Schedule", value: JSON.stringify(change.schedule, null, 2) }, { label: "Runs in", value: change.runIn === "home" ? "Home Chat" : change.runIn === "background" ? "Background, report to Home Chat" : change.runIn === "week" ? "This week's workspace" : "New chat" }, { label: "Runtime & permissions", value: change.runtime ? JSON.stringify(change.runtime, null, 2) : "Use bot settings (Home Chat retains its existing configuration)" }];
}
