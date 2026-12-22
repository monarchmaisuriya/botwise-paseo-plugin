import { z } from "zod";

// A bot's work: one numbered item per deliverable or decision, with a status
// the bot moves as the work moves, and a question with quick-reply options when it needs its owner.
export const ITEM_STATUSES = ["planned", "working", "waiting", "needs_you", "done", "canceled"] as const;
export const itemStatusSchema = z.enum(ITEM_STATUSES);
export type ItemStatus = z.infer<typeof itemStatusSchema>;
export const OPEN_STATUSES: readonly ItemStatus[] = ["needs_you", "working", "waiting", "planned"];
export const isOpen = (status: ItemStatus): boolean => OPEN_STATUSES.includes(status);

export const STATUS_NAMES: Record<ItemStatus, string> = {
  planned: "Planned",
  working: "In progress",
  waiting: "Waiting",
  needs_you: "Needs you",
  done: "Done",
  canceled: "Canceled",
};

export const MAX_TITLE_CHARS = 200;
export const MAX_ITEM_TEXT_CHARS = 8_000;
export const MAX_ASK_CHARS = 140;
export const MAX_OPTIONS = 6;
export const MAX_WAIT_NOTE_CHARS = 200;
export const MAX_ITEMS = 500;
export const MAX_CLOSED_KEPT = 200;

export const optionSchema = z.object({ label: z.string().min(1).max(80), detail: z.string().max(200).nullable() });
export type ItemOption = z.infer<typeof optionSchema>;

export const questionSchema = z.object({
  id: z.string(),
  text: z.string().min(1).max(MAX_ASK_CHARS),
  options: z.array(optionSchema).max(MAX_OPTIONS),
  // Index into options of the bot's recommendation, or null.
  recommended: z.number().int().nonnegative().nullable(),
  answer: z.string().nullable(),
  answeredAt: z.string().nullable(),
});
export type ItemQuestion = z.infer<typeof questionSchema>;

export const actorSchema = z.enum(["bot", "owner", "botwise"]);
export type ItemActor = z.infer<typeof actorSchema>;

export const itemEventSchema = z.object({
  id: z.string(),
  at: z.string(),
  by: actorSchema,
  kind: z.enum(["made", "status", "comment", "edited", "linked", "asked", "answered"]),
  // Free text shown in Activity: the comment, the new status, the question, the answer.
  text: z.string(),
  status: itemStatusSchema.nullable(),
});
export type ItemEvent = z.infer<typeof itemEventSchema>;

export const linkSchema = z.object({ kind: z.enum(["chat", "worker", "url"]), ref: z.string(), title: z.string().nullable() });
export type ItemLink = z.infer<typeof linkSchema>;

export const workerAttemptSchema = z.object({
  id: z.string().uuid(),
  agentId: z.string().uuid(),
  botId: z.string().min(1),
  item: z.number().int().positive(),
  parentAgentId: z.string().min(1),
  title: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(MAX_ITEM_TEXT_CHARS),
  branch: z.string().regex(/^[A-Za-z0-9._/-]{1,80}$/),
  base: z.string().min(1).max(120).nullable(),
  cwd: z.string().min(1).max(4_096),
  phase: z.enum(["creating", "linked", "unknown", "ended"]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  linkedAt: z.string().datetime().nullable(),
  endedAt: z.string().datetime().nullable(),
  note: z.string().max(2_000).nullable(),
  acknowledgedAt: z.string().datetime().nullable(),
  acknowledgementNote: z.string().trim().min(1).max(2_000).nullable(),
  // The message telling the bot's Home Chat that this worker ended. Claimed as "sending" in the same write that
  // records the end, so a repeated end hook never sends twice; an interrupted send becomes "uncertain", never resent.
  notice: z.object({ delivery: z.enum(["sending", "sent", "failed", "uncertain"]), note: z.string().max(2_000).nullable() }).optional(),
});
export type WorkerAttempt = z.infer<typeof workerAttemptSchema>;
export const isProtectedWorker = (worker: WorkerAttempt): boolean => worker.phase !== "ended" && worker.acknowledgedAt === null;

export const itemEvidenceSchema = z.object({
  summary: z.string().trim().min(1).max(2_000),
  checks: z.array(z.object({ criterion: z.string().trim().min(1).max(500), result: z.enum(["passed", "failed", "not_checked"]), reference: z.string().max(1_000).nullable() })).max(20),
  source: z.enum(["bot", "owner"]),
  recordedAt: z.string(),
});
export type ItemEvidence = z.infer<typeof itemEvidenceSchema>;

export const itemSchema = z.object({
  number: z.number().int().positive(),
  title: z.string().min(1).max(MAX_TITLE_CHARS),
  description: z.string().max(MAX_ITEM_TEXT_CHARS).nullable(),
  doneMeans: z.string().max(MAX_ITEM_TEXT_CHARS).nullable(),
  evidence: itemEvidenceSchema.optional(),
  status: itemStatusSchema,
  // The chat (agent id) the item was made in; answers go there.
  chatId: z.string().nullable(),
  wait: z.string().max(MAX_WAIT_NOTE_CHARS).nullable(),
  closeNote: z.string().nullable(),
  questions: z.array(questionSchema),
  links: z.array(linkSchema),
  workers: z.array(workerAttemptSchema).optional(),
  // Follow-up passes in a row that found no progress (a status change, a link or an owner event since lastEventId).
  followUps: z.object({ passes: z.number().int().nonnegative(), lastPassAt: z.string(), lastEventId: z.string().nullable() }).optional(),
  events: z.array(itemEventSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
  closedAt: z.string().nullable(),
});
export type Item = z.infer<typeof itemSchema>;

export const itemsFileSchema = z.object({ counter: z.number().int().nonnegative(), items: z.array(itemSchema) });
export type ItemsFile = z.infer<typeof itemsFileSchema>;

export function openQuestions(item: Item): ItemQuestion[] {
  return item.questions.filter((question) => question.answer === null);
}

// --- Automations -----------------------------------------------------------------------------------------

export const SCHEDULE_KINDS = ["hourly", "daily", "weekdays", "weekly", "cron"] as const;
export const scheduleSchema = z.object({
  kind: z.enum(SCHEDULE_KINDS),
  // "HH:MM" for daily, weekdays and weekly; minute past the hour for hourly ("MM" stored as "00:MM").
  time: z.string().regex(/^\d{2}:\d{2}$/),
  // 0 = Sunday ... 6 = Saturday, for weekly.
  day: z.number().int().min(0).max(6),
  // Five-field cron, for kind "cron".
  cron: z.string().max(100),
  timezone: z.string().min(1).max(100).optional(),
  // Every N minutes after the last slot, instead of the clock schedule above. 5 to 1440.
  everyMinutes: z.number().int().min(5).max(1440).optional(),
});
export type Schedule = z.infer<typeof scheduleSchema>;

export const runSchema = z.object({
  at: z.string(), status: z.enum(["running", "succeeded", "failed", "skipped"]), agentId: z.string().nullable(), note: z.string().nullable(),
  outcome: z.enum(["launched", "running", "waiting_permission", "succeeded", "failed", "canceled", "unknown"]).optional(),
  turnId: z.string().nullable().optional(), delivery: z.enum(["sending", "sent", "failed", "uncertain"]).optional(),
  id: z.string().optional(), slot: z.string().nullable().optional(), trigger: z.enum(["manual", "scheduled"]).optional(),
  phase: z.enum(["creating", "dispatching", "running", "waiting_permission", "ended", "unknown"]).optional(),
  startedAt: z.string().optional(), endedAt: z.string().optional(), observedAt: z.string().optional(),
  dispatchNote: z.string().nullable().optional(), deliveryNote: z.string().nullable().optional(),
  acknowledgedAt: z.string().optional(), acknowledgementNote: z.string().min(1).max(2000).optional(),
});
export type AutomationRun = z.infer<typeof runSchema>;

export const FOLDER_PATTERN = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
export const automationFolderSchema = z.string().min(1).max(200).regex(FOLDER_PATTERN).nullable().optional();

export const RUN_IN = ["home", "workspace", "background"] as const;

export const automationSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(120),
  prompt: z.string().min(1).max(MAX_ITEM_TEXT_CHARS),
  schedule: scheduleSchema,
  // "home" sends the task to Home Chat; "workspace" opens a new tab in the automation's own hidden workspace;
  // "background" starts a hidden run that posts its report to Home Chat. Rows saved before 2.29.0 hold "new" or
  // "week", which both became "workspace"; they are read as that and written back as that on the next save.
  runIn: z.preprocess((value) => (value === "new" || value === "week" ? "workspace" : value), z.enum(RUN_IN)),
  active: z.boolean(),
  after: z.array(z.string().min(1)).max(5).optional(),
  folder: automationFolderSchema,
  overlapPolicy: z.enum(["allow", "skip"]).optional(),
  // The item this automation works on; its Home Chat report names it.
  item: z.number().int().positive().nullable().optional(),
  createdAt: z.string(),
  // Set before a run starts, so a reload never starts the same slot twice.
  lastSlot: z.string().nullable(),
  runs: z.array(runSchema),
  runtime: z.object({ provider: z.string().min(1), model: z.string().min(1), modeId: z.string().nullable(), thinkingOptionId: z.string().nullable(), providerOptions: z.record(z.string(), z.union([z.string(), z.boolean()])) }).nullable().default(null),
});
export type Automation = z.infer<typeof automationSchema>;
export const MAX_AUTOMATIONS = 50;
export const MAX_RUNS_KEPT = 20;

// --- Suggestions (Look around) ----------------------------------------------------------------------------

export const suggestionSchema = z.object({ id: z.string(), title: z.string().max(200), why: z.string().max(500), ask: z.string().max(2_000), link: z.string().nullable(), at: z.string() });
export type Suggestion = z.infer<typeof suggestionSchema>;
export const MAX_SUGGESTIONS = 5;

// --- Memory history ---------------------------------------------------------------------------------------

export const memoryAuthorSchema = z.enum(["chat", "owner", "tidy-up", "undo"]);
export const memoryHistoryRowSchema = z.object({
  id: z.string(),
  at: z.string(),
  by: memoryAuthorSchema,
  // The chat title for "chat", the row undone for "undo".
  source: z.string().nullable(),
  added: z.array(z.string()),
  removed: z.array(z.string()),
  // The full file before this change, so Undo restores it exactly.
  before: z.string(),
});
export type MemoryHistoryRow = z.infer<typeof memoryHistoryRowSchema>;
export const MEMORY_HISTORY_DAYS = 90;
