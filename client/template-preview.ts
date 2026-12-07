import type { BotTemplate } from "../shared/templates";

export function templatePreviewSummary(template: Pick<BotTemplate, "connectors" | "schedules" | "events">): string[] {
  return [
    ...(template.connectors.length ? [`Works best with: ${template.connectors.join(", ")}. Set up in Connectors.`] : []),
    ...(template.schedules.length ? [`${template.schedules.length} schedule${template.schedules.length === 1 ? "" : "s"} included, starts off: ${template.schedules.map((schedule) => schedule.when).join("; ")}.`] : []),
    ...(template.events.length ? [`${template.events.length} event trigger${template.events.length === 1 ? "" : "s"} to set up in Connectors.`] : []),
  ];
}
