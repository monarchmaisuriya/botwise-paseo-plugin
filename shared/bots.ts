import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { botConnectorsSchema } from "./connectors";
import { automationSchema, FOLDER_PATTERN, itemSchema, itemStatusSchema, memoryHistoryRowSchema, scheduleSchema, suggestionSchema } from "./items";

// An automation as screens show it: its record plus when it runs next and how its schedule reads.
export const automationViewSchema = automationSchema.extend({ next: z.string().nullable(), when: z.string() });
export type AutomationView = z.infer<typeof automationViewSchema>;

export const MAX_FILE_CHARS = 32_000;
export const MAX_NOTE_CHARS = 1_000;
export const MAX_NAME_CHARS = 60;
export const MAX_PURPOSE_CHARS = 500;
export const MAX_SCANNED_AGENTS = 1_000;

// Agent metadata key and launch environment variable that bind an agent to a bot.
export const BOT_METADATA_KEY = "botwise";
export const BOT_ENV = "PASEO_BOT";

// Providers that Paseo opens natively, so plugin instructions reach them. ACP providers do not
// receive system instructions (https://paseo.sh/docs/plugins/hooks.md), and the provider snapshot
// does not say which providers use ACP, so support is this explicit list.
export const SUPPORTED_PROVIDERS = ["claude", "codex", "opencode"] as const;
export const UNTESTED_PROVIDERS: readonly string[] = ["opencode"];

export function isSupportedProvider(provider: string): boolean {
  return (SUPPORTED_PROVIDERS as readonly string[]).includes(provider.split("/")[0]);
}

// Where a binding came from, which decides what the agent is given.
// "app": the owner started the chat in Paseo, or an automation the owner turned on did: full bot tools.
// "env": started by a connector, or created with PASEO_BOT (a script or a trigger you run): item tools only,
//        memory read-only, no automations or workers.
// "look": a look-around run (read-only mode, bot_suggest only). "tidy": a memory upkeep run (no tools).
// "worker": code work a bot handed to a new agent in its own worktree: no bot tools or rules.
// "slack-workspace": an agent in a workspace the owner approved from a Slack request: no bot tools, rules or servers.
export const BINDING_SOURCES = ["app", "env", "look", "tidy", "worker", "slack-workspace"] as const;
export type BindingSource = (typeof BINDING_SOURCES)[number];

export const botIdSchema = z.string().regex(/^[a-z0-9-]{1,40}-[a-z2-7]{6}$/, "Expected a bot id such as scout-k3m2xq");
export const fileKindSchema = z.enum(["soul", "memory"]);
export type FileKind = z.infer<typeof fileKindSchema>;

// Botwise's own bot pictures (client/avatars.ts) and tile colors.
export const MASCOTS = ["spark",  "bolt",  "pip",  "echo",  "nova",  "sprout",  "quill",  "rivet",  "beam",  "juno",  "scout",  "orbit",  "patch",  "tally",  "fable",  "gizmo",  "lumen",  "mochi",  "cobalt",  "pebble"] as const;
export const DEFAULT_MASCOT = "spark";
// Picture ids used by Botwise 0.0.0, read as the picture in the same place in today's list.
const RETIRED_MASCOTS: Record<string, (typeof MASCOTS)[number]> = {"A1":  "spark",  "B1":  "bolt",  "D1":  "pip",  "E1":  "echo",  "F1":  "nova",  "G1":  "sprout",  "H1":  "quill",  "H2":  "rivet",  "I1":  "beam",  "J1":  "juno",  "K2":  "scout",  "L2":  "orbit",  "M1":  "patch",  "N1":  "tally",  "O1":  "fable",  "P3":  "gizmo",  "Q1":  "lumen",  "R3":  "mochi",  "S2":  "cobalt",  "T1":  "pebble"};
export const DEFAULT_AVATAR_COLOR = "#b3dbf4";
export const AVATAR_COLORS = [DEFAULT_AVATAR_COLOR, "#ffffff", "#c9b8e8", "#f4c4cf", "#f8cfa8", "#f6e3a1", "#c5dfb5", "#b5e3d8", "#8fa3b8", "#3a3f4b", "#1f2126"] as const;
export const avatarSchema = z.object({
  mascot: z.preprocess((value) => (typeof value === "string" && value in RETIRED_MASCOTS ? RETIRED_MASCOTS[value] : value), z.enum(MASCOTS)).catch(DEFAULT_MASCOT),
  color: z.string().regex(/^#[0-9a-f]{6}$/),
});
export type BotAvatar = z.infer<typeof avatarSchema>;

export const notificationsSchema = z.object({ needsPermission: z.boolean(), taskComplete: z.boolean(), couldNotFinish: z.boolean() });

// Look around: a few times a day the bot reads what is waiting and lists next steps under Suggestions.
export const LOOK_AROUND_EVERY = { "every-4h": [8, 12, 16, 20], "every-2h": [8, 10, 12, 14, 16, 18, 20], "twice-daily": [8, 13], mornings: [8] } as const;
export const LOOK_AROUND_LABELS: Record<keyof typeof LOOK_AROUND_EVERY, string> = {
  "every-4h": "Every 4 hours, 8 AM to 8 PM",
  "every-2h": "Every 2 hours, 8 AM to 8 PM",
  "twice-daily": "Twice a day, 8 AM and 1 PM",
  mornings: "Each morning at 8 AM",
};
export const lookAroundSchema = z.object({
  on: z.boolean(),
  every: z.enum(["every-4h", "every-2h", "twice-daily", "mornings"]),
  weekdaysOnly: z.boolean(),
  focus: z.string().max(500),
});
export type LookAround = z.infer<typeof lookAroundSchema>;
export const LOOK_AROUND_DEFAULTS: LookAround = { on: true, every: "every-4h", weekdaysOnly: true, focus: "" };

// Memory upkeep: the bot tidies MEMORY.md after 3 AM, following a day with new chats.
export const TIDY_UP_LABELS = { night: "Each night after 3 AM", week: "Once a week, after 3 AM" } as const;
export const tidyUpSchema = z.object({ on: z.boolean(), every: z.enum(["night", "week"]) });
export type TidyUp = z.infer<typeof tidyUpSchema>;
export const TIDY_UP_DEFAULTS: TidyUp = { on: true, every: "night" };
export const STALE_CHOICES = [3, 5, 7, 14] as const;

export const workerModeSchema = z.object({ kind: z.enum(["fast", "chat"]) });
export type WorkerMode = z.infer<typeof workerModeSchema>;
// The mode, and any provider option, a "fast" worker starts with. Claude auto has a classifier that blocks risky
// actions; Codex auto-review routes approvals to a reviewer; OpenCode auto_accept approves everything, with no check.
export const WORKER_FAST_MODES: Record<string, { modeId: string; options: Record<string, boolean>; label: string; checked: boolean }> = {
  claude: { modeId: "auto", options: {}, label: "Claude auto mode", checked: true },
  codex: { modeId: "auto-review", options: {}, label: "Codex auto-review", checked: true },
  opencode: { modeId: "build", options: { auto_accept: true }, label: "OpenCode auto-accept", checked: false },
};

// Follow-up: a few times a day, the bot's open Waiting, Planned and stale items go to its Home Chat.
export const followUpSchema = z.object({ on: z.boolean(), every: z.enum(["every-4h", "every-2h", "twice-daily", "mornings"]), weekdaysOnly: z.boolean() });
export type FollowUp = z.infer<typeof followUpSchema>;
export const FOLLOW_UP_DEFAULTS: FollowUp = { on: false, every: "every-4h", weekdaysOnly: true };
export const FOLLOW_UP_STOP_AFTER = 3;

export const botSchema = z.object({
  id: botIdSchema,
  name: z.string().trim().min(1, "Name is required").max(MAX_NAME_CHARS),
  purpose: z.string().trim().max(MAX_PURPOSE_CHARS),
  provider: z.string().min(1, "Pick a provider"),
  model: z.string().min(1, "Pick a model"),
  modeId: z.string().min(1).nullable(),
  cwd: z.string().min(1, "Pick a working folder"),
  memoryEnabled: z.boolean().default(true),
  thinkingOptionId: z.string().min(1).nullable().default(null),
  providerOptions: z.record(z.string(), z.union([z.string().max(512), z.boolean()])).default({}),
  delegationNote: z.string().trim().max(240).default(""),
  unreadResult: z.object({ id: z.string(), agentId: z.string(), failed: z.boolean() }).nullable().default(null),
  // False means paused: no new chats, automations, look around or memory upkeep.
  enabled: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  // Fields added in 2.0. Defaults let a 1.x bot.json read unchanged.
  avatar: avatarSchema.default({ mascot: DEFAULT_MASCOT, color: DEFAULT_AVATAR_COLOR }),
  notifications: notificationsSchema.default({ needsPermission: true, taskComplete: true, couldNotFinish: true }),
  // Bots from before 2.0 have neither field and read them as off, so an upgrade never starts paid background
  // runs on its own. New bots are created with background routines on.
  lookAround: lookAroundSchema.default({ ...LOOK_AROUND_DEFAULTS, on: false }),
  tidyUp: tidyUpSchema.default({ ...TIDY_UP_DEFAULTS, on: false }),
  itemsStaleDays: z.number().int().positive().nullable().default(7),
  whoCanAsk: z.array(z.string().min(1).max(100)).max(50).default([]),
  // Where people reach the bot through Botwise's own connectors (Slack, GitHub, Jira).
  connectors: botConnectorsSchema.default({}),
  // Tell the bot's Home Chat when one of its workers ends. Messages only; no new permissions.
  wakeOnEvents: z.boolean().default(true),
  // How workers start: "fast" uses the provider's least-asking mode that has a check where one exists (see
  // WORKER_FAST_MODES); "chat" uses the bot's own chat settings.
  workerMode: workerModeSchema.default({ kind: "fast" }),
  // When the owner was last told which worker mode applies; null sends the notice again.
  workerModeNoticeAt: z.string().nullable().default(null),
  // A scheduled message to Home Chat listing open items to follow up. Off by default.
  followUp: followUpSchema.default(FOLLOW_UP_DEFAULTS),
  lastFollowUpAt: z.string().nullable().default(null),
  // The agent id of the bot's Home Chat, null until it is first opened or after it was archived.
  homeChatId: z.string().nullable().default(null),
  weekWorkspaces: z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.string().min(1)).optional(),
  folderWeekWorkspaces: z.record(z.string().min(1).max(200).regex(FOLDER_PATTERN), z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.string().min(1))).optional(),
  // The hidden workspace each "Its own workspace" automation opens a new tab in, by automation id.
  automationWorkspaces: z.record(z.string().min(1), z.string().min(1)).optional(),
  // The hidden workspace that holds this bot's other chats (started in Botwise, from connectors, delegated).
  chatsWorkspaceId: z.string().min(1).optional(),
  homeCreation: z.object({ agentId: z.string().uuid(), state: z.enum(["creating", "unknown"]), at: z.string() }).nullable().optional(),
  homeCreationAcknowledgement: z.object({ agentId: z.string().uuid(), at: z.string(), note: z.string().min(1).max(2_000) }).optional(),
  // True until the owner's first message to a new bot is handled.
  firstRun: z.boolean().default(false),
  templateId: z.string().nullable().default(null),
  // When look around and memory upkeep last ran (ISO), so the scheduler runs each slot once.
  lastLookAt: z.string().nullable().default(null),
  lastTidyAt: z.string().nullable().default(null),
  lastChatAt: z.string().nullable().default(null),
});
export type Bot = z.infer<typeof botSchema>;

export const botInputSchema = botSchema
  .pick({ name: true, purpose: true, provider: true, model: true, modeId: true, enabled: true })
  .extend({
    id: botIdSchema.optional(),
    expectedUpdatedAt: z.string().optional(),
    // Optional: a new bot without one works in its own home folder.
    cwd: z.string().optional(),
    avatar: avatarSchema.optional(),
    memoryEnabled: z.boolean().optional(),
    thinkingOptionId: z.string().min(1).nullable().optional(),
    providerOptions: z.record(z.string(), z.union([z.string().max(512), z.boolean()])).optional(),
    delegationNote: z.string().trim().max(240).optional(),
    notifications: notificationsSchema.optional(),
    lookAround: lookAroundSchema.optional(),
    tidyUp: tidyUpSchema.optional(),
    itemsStaleDays: z.number().int().positive().nullable().optional(),
    whoCanAsk: z.array(z.string().min(1).max(100)).max(50).optional(),
    // First instructions, used only when creating a bot (for example from a template).
    soul: z.string().max(MAX_FILE_CHARS).optional(),
    templateId: z.string().optional(),
  });
export type BotInput = z.infer<typeof botInputSchema>;

export const botFileSchema = z.object({ text: z.string(), revision: z.string() });
export type BotFile = z.infer<typeof botFileSchema>;

export const MAX_REQUESTS_SHOWN = 3;
export const MAX_DETAIL_CHARS = 500;

// One pending permission, trimmed to what a card needs. `detail` is the command, file path or description.
export const permissionSummarySchema = z.object({
  id: z.string(),
  kind: z.enum(["tool", "plan", "question", "mode", "other"]),
  title: z.string(),
  detail: z.string().nullable(),
  actions: z.array(z.object({ id: z.string(), label: z.string(), behavior: z.enum(["allow", "deny"]) })),
  // True only when the card shows everything the approval covers; otherwise the owner answers in the chat.
  answerable: z.boolean(),
  // True for a shell command that can be remembered (exact command and folder) with Always allow.
  rememberable: z.boolean().default(false),
  // The folder a shell command runs in, when the request names it; otherwise the chat's folder is used.
  cwd: z.string().nullable().default(null),
});
export type PermissionSummary = z.infer<typeof permissionSummarySchema>;

export const conversationSchema = z.object({
  agentId: z.string(),
  workspaceId: z.string().nullable(),
  title: z.string().nullable(),
  status: z.enum(["initializing", "idle", "running", "error", "closed"]),
  needsYou: z.enum(["permission", "error"]).nullable(),
  requiresAttention: z.boolean().optional(),
  attentionReason: z.enum(["finished", "error", "permission"]).nullable().optional(),
  archived: z.boolean(),
  updatedAt: z.string(),
  source: z.enum(["app", "env"]),
  provider: z.string().default(""),
  model: z.string().nullable().default(null),
  requests: z.array(permissionSummarySchema),
  lastError: z.string().nullable(),
  // Background work and agents the chat started and is still waiting on; 0 from hosts that predate it.
  waitingOn: z.number().int().nonnegative().default(0),
  // The automation this chat is a run of, and whether it runs hidden (no tab to open).
  automationId: z.string().nullable().default(null),
  background: z.boolean().default(false),
});
export type Conversation = z.infer<typeof conversationSchema>;

export const botSummarySchema = z.object({
  bot: botSchema,
  conversations: z.array(conversationSchema),
  // Open items by status, for the bot's status line ("1 needs you · 2 working").
  items: z.object({ needsYou: z.number().int().nonnegative(), working: z.number().int().nonnegative(), open: z.number().int().nonnegative(), latest: z.string().nullable() }).default({ needsYou: 0, working: 0, open: 0, latest: null }),
  // Active automations, for the bot's card; null when its automations file could not be read.
  automations: z.number().int().nonnegative().nullable().default(0),
});
export type BotSummary = z.infer<typeof botSummarySchema>;

export const listBotsRpc = defineRpc({
  name: "botwise.list",
  input: z.object({}),
  output: z.object({ bots: z.array(botSummarySchema), scanTruncated: z.boolean() }),
});

// Bots only, without scanning agents: cheap enough for every composer and sidebar row.
export const botsOnlyRpc = defineRpc({
  name: "botwise.bots",
  input: z.object({}),
  output: z.object({ bots: z.array(botSchema) }),
});

export const memoryContextRpc = defineRpc({ name: "botwise.memory.context", input: z.object({}), output: z.object({ status: z.enum(["available", "unavailable", "unknown"]), reason: z.string() }) });
// Botwise's tools that a provider's Paseo tool policy blocked at its latest bot chat open, per provider.
export const toolPolicyRpc = defineRpc({ name: "botwise.tool-policy", input: z.object({}), output: z.object({ blocked: z.array(z.object({ provider: z.string(), tools: z.array(z.string()) })) }) });
export const acknowledgeResultRpc = defineRpc({ name: "botwise.result.viewed", input: z.object({ botId: botIdSchema, resultId: z.string(), agentId: z.string() }), output: z.object({ ok: z.literal(true) }) });

export const getBotRpc = defineRpc({
  name: "botwise.get",
  input: z.object({ botId: botIdSchema }),
  output: z.object({
    bot: botSchema,
    soul: botFileSchema,
    memory: botFileSchema,
    conversations: z.array(conversationSchema),
    conversationsError: z.string().nullable(),
  }),
});

export const saveBotRpc = defineRpc({
  name: "botwise.save",
  input: botInputSchema,
  output: z.object({ bot: botSchema }),
});

// The settings the Settings tab changes one at a time; only the fields given change.
export const botPatchSchema = z.object({
  enabled: z.boolean(),
  memoryEnabled: z.boolean(),
  notifications: notificationsSchema,
  lookAround: lookAroundSchema,
  tidyUp: tidyUpSchema,
  itemsStaleDays: z.number().int().positive().nullable(),
  whoCanAsk: z.array(z.string().min(1).max(100)).max(50),
  connectors: botConnectorsSchema,
  wakeOnEvents: z.boolean(),
  workerMode: workerModeSchema,
  followUp: followUpSchema,
}).partial();
export type BotPatch = z.infer<typeof botPatchSchema>;

export const patchBotRpc = defineRpc({
  name: "botwise.patch",
  input: z.object({ botId: botIdSchema, patch: botPatchSchema, expectedUpdatedAt: z.string().optional() }),
  output: z.object({ bot: botSchema }),
});

export const saveFileRpc = defineRpc({
  name: "botwise.file.save",
  input: z.object({ botId: botIdSchema, file: fileKindSchema, text: z.string(), revision: z.string() }),
  output: z.object({ revision: z.string() }),
});

export const removeBotRpc = defineRpc({
  name: "botwise.remove",
  input: z.object({ botId: botIdSchema }),
  output: z.object({ trashedTo: z.string(), archived: z.number().int().nonnegative().default(0), leftOpen: z.number().int().nonnegative().default(0), warning: z.string().nullable().default(null) }),
});

export const startChatRpc = defineRpc({
  name: "botwise.chat.start",
  input: z.object({ botId: botIdSchema, prompt: z.string().optional(), library: z.boolean().optional() }),
  output: z.object({ agentId: z.string(), workspaceId: z.string().nullable() }),
});

// Archives one bot chat (the sidebar row menu). Only chats bound to a bot can be archived this way.
export const archiveChatRpc = defineRpc({
  name: "botwise.chat.archive",
  input: z.object({ agentId: z.string().min(1) }),
  output: z.object({ ok: z.literal(true) }),
});

export const providerOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  supported: z.boolean(),
  note: z.string().nullable(),
  modes: z.array(z.object({ id: z.string(), label: z.string() })),
  models: z.array(z.object({ id: z.string(), label: z.string(), thinkingOptions: z.array(z.object({ id: z.string(), label: z.string() })).default([]) })),
  defaultModel: z.string().nullable(),
});
export type ProviderOption = z.infer<typeof providerOptionSchema>;

export const listProvidersRpc = defineRpc({
  name: "botwise.providers",
  input: z.object({}),
  output: z.object({ providers: z.array(providerOptionSchema) }),
});

export const providerControlsRpc = defineRpc({ name: "botwise.provider.controls", input: z.object({ provider: z.string().min(1), model: z.string().min(1), cwd: z.string().min(1), modeId: z.string().nullable(), thinkingOptionId: z.string().nullable() }), output: z.object({ controls: z.array(z.object({ key: z.string(), label: z.string(), type: z.enum(["toggle", "select"]), choices: z.array(z.object({ value: z.string(), label: z.string() })).default([]) })) }) });

export const respondPermissionRpc = defineRpc({
  name: "botwise.permission.respond",
  input: z.object({ agentId: z.string().min(1), requestId: z.string().min(1), behavior: z.enum(["allow", "deny"]), actionId: z.string().optional() }),
  output: z.object({ ok: z.literal(true) }),
});

// Remember an approved shell request: the exact command in the exact folder, for the bot that asked.
export const rememberApprovalRpc = defineRpc({
  name: "botwise.permission.remember",
  input: z.object({ agentId: z.string().min(1), requestId: z.string().min(1) }),
  output: z.object({ ok: z.literal(true) }),
});
export const approvalRuleViewSchema = z.object({ id: z.string(), command: z.string(), cwd: z.string(), createdAt: z.string(), uses: z.number(), lastUsedAt: z.string().nullable() });
export const approvalRulesRpc = defineRpc({
  name: "botwise.approvals",
  input: z.object({ botId: botIdSchema, remove: z.string().optional() }),
  output: z.object({ rules: z.array(approvalRuleViewSchema) }),
});

// A bot's MCP servers: list, save, toggle, remove, and the servers other apps on this computer already have.
const mcpRecord = z.record(z.string().max(200), z.string().max(8_000));
export const mcpConfigInputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("stdio"), command: z.string().min(1).max(1_000), args: z.array(z.string().max(2_000)).max(100).optional(), env: mcpRecord.optional() }),
  z.object({ type: z.literal("http"), url: z.string().url(), headers: mcpRecord.optional() }),
  z.object({ type: z.literal("sse"), url: z.string().url(), headers: mcpRecord.optional() }),
]);
export const mcpServerViewSchema = z.object({ name: z.string(), enabled: z.boolean(), type: z.enum(["stdio", "http", "sse"]), target: z.string(), secretKeys: z.array(z.string()), addedAt: z.string() });
export type McpServerViewData = z.infer<typeof mcpServerViewSchema>;
export const mcpServersRpc = defineRpc({
  name: "botwise.mcp",
  input: z.object({
    botId: botIdSchema,
    action: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("list") }),
      z.object({ kind: z.literal("save"), name: z.string().min(1).max(64), config: mcpConfigInputSchema }),
      z.object({ kind: z.literal("toggle"), name: z.string().min(1).max(64), enabled: z.boolean() }),
      z.object({ kind: z.literal("remove"), name: z.string().min(1).max(64) }),
      z.object({ kind: z.literal("import"), source: z.string(), name: z.string().min(1).max(64) }),
    ]),
  }),
  output: z.object({ servers: z.array(mcpServerViewSchema), importable: z.array(z.object({ source: z.string(), name: z.string(), type: z.enum(["stdio", "http", "sse"]), target: z.string() })) }),
});

// A question card: the item, read for the bot bound to the chat the card is in (never a bot the client names).
export const chatItemRpc = defineRpc({
  name: "botwise.chat.item",
  input: z.object({ agentId: z.string().min(1), item: z.number().int().positive() }),
  output: z.object({ botId: z.string(), botName: z.string(), item: itemSchema }),
});

export const MAX_HISTORY_VERSIONS = 20;
export const historyIdSchema = z.string().regex(/^(soul|memory)-[0-9TZ-]+(-[a-z0-9]{4})?$/, "Unknown version");

export const fileHistoryRpc = defineRpc({
  name: "botwise.file.history",
  input: z.object({ botId: botIdSchema, file: fileKindSchema }),
  output: z.object({ versions: z.array(z.object({ id: historyIdSchema, savedAt: z.string(), chars: z.number().int().nonnegative() })) }),
});

export const fileVersionRpc = defineRpc({
  name: "botwise.file.version",
  input: z.object({ botId: botIdSchema, file: fileKindSchema, id: historyIdSchema }),
  output: z.object({ text: z.string() }),
});

// --- Bot Home, items, automations, memory (2.0) ------------------------------------------------------------

export const homeSchema = z.object({
    bot: botSchema,
    items: z.array(itemSchema),
    stale: z.array(z.number()),
    conversations: z.array(conversationSchema),
    conversationsError: z.string().nullable(),
    automations: z.array(automationViewSchema),
    suggestions: z.array(suggestionSchema),
    upNext: z.object({ lookAround: z.object({ supported: z.boolean(), next: z.string().nullable(), last: z.string().nullable(), running: z.boolean() }), tidyUp: z.object({ supported: z.boolean(), next: z.string().nullable(), last: z.string().nullable() }) }),
    // The latest follow-up passes, newest first.
    followUps: z.array(z.object({ at: z.string(), result: z.enum(["sent", "nothing", "escalated", "skipped-permission", "skipped-paused", "failed", "uncertain"]), items: z.array(z.number()), escalated: z.array(z.number()), note: z.string().nullable() })).default([]),
});
export type HomeData = z.infer<typeof homeSchema>;

export const homeRpc = defineRpc({ name: "botwise.home", input: z.object({ botId: botIdSchema }), output: homeSchema });

export const itemShowRpc = defineRpc({
  name: "botwise.item.show",
  input: z.object({ botId: botIdSchema, item: z.number().int().positive() }),
  output: z.object({ item: itemSchema }),
});

// The owner's answer to an item: a quick-reply option or their own words. It is delivered to the item's chat.
export const itemAnswerRpc = defineRpc({
  name: "botwise.item.answer",
  input: z.object({ botId: botIdSchema, item: z.number().int().positive(), questionId: z.string().nullable(), answer: z.string().min(1).max(8_000) }),
  output: z.object({ item: itemSchema, delivered: z.boolean() }),
});

export const itemStatusRpc = defineRpc({
  name: "botwise.item.status",
  input: z.object({ botId: botIdSchema, item: z.number().int().positive(), status: itemStatusSchema, note: z.string().max(8_000).optional(), evidence: itemSchema.shape.evidence.unwrap().omit({ source: true, recordedAt: true }).optional() }),
  output: z.object({ item: itemSchema }),
});

export const workerInspectRpc = defineRpc({ name: "botwise.worker.inspect", input: z.object({ botId: botIdSchema, item: z.number().int().positive(), attempt: z.string().uuid() }), output: z.object({ item: itemSchema }) });
export const workerAcknowledgeRpc = defineRpc({ name: "botwise.worker.acknowledge", input: z.object({ botId: botIdSchema, item: z.number().int().positive(), attempt: z.string().uuid(), expected: z.string().min(1), note: z.string().trim().min(1).max(2_000) }), output: z.object({ acknowledged: z.literal(true) }) });

export const automationSaveRpc = defineRpc({
  name: "botwise.automation.save",
  input: z.object({ botId: botIdSchema, id: z.string().optional(), name: z.string().min(1).max(120), prompt: z.string().min(1).max(8_000), schedule: scheduleSchema, runIn: automationSchema.shape.runIn, watch: automationSchema.shape.watch, active: z.boolean(), runtime: automationSchema.shape.runtime.optional(), overlapPolicy: z.enum(["allow", "skip"]).optional(), after: z.array(z.string().min(1)).max(5).optional(), folder: automationSchema.shape.folder, item: automationSchema.shape.item }),
  output: z.object({ automation: automationViewSchema }),
});

// An automation's webhook: read its URL, create or rotate the secret, or remove it.
export const automationWebhookRpc = defineRpc({
  name: "botwise.automation.webhook",
  input: z.object({ botId: botIdSchema, id: z.string().min(1), action: z.enum(["get", "create", "remove"]) }),
  output: z.object({ url: z.string().nullable() }),
});

export const automationActionRpc = defineRpc({
  name: "botwise.automation.action",
  input: z.object({ botId: botIdSchema, id: z.string(), action: z.enum(["pause", "resume", "run", "delete"]) }),
  output: z.object({ ok: z.literal(true) }),
});

export const automationRunAcknowledgeRpc = defineRpc({ name: "botwise.automation.run.acknowledge", input: z.object({ botId: botIdSchema, id: z.string().min(1), at: z.string().min(1), expected: z.string().min(1), note: z.string().trim().min(1).max(2_000) }), output: z.object({ ok: z.literal(true) }) });

export const suggestionActionRpc = defineRpc({
  name: "botwise.suggestion.action",
  input: z.object({ botId: botIdSchema, id: z.string(), action: z.enum(["start", "dismiss"]) }),
  output: z.object({ agentId: z.string().nullable() }),
});

export const lookNowRpc = defineRpc({ name: "botwise.look.now", input: z.object({ botId: botIdSchema }), output: z.object({ ok: z.literal(true) }) });

export const memoryHistoryRpc = defineRpc({
  name: "botwise.memory.history",
  input: z.object({ botId: botIdSchema }),
  output: z.object({ rows: z.array(memoryHistoryRowSchema.omit({ before: true })) }),
});

export const memoryEditRpc = defineRpc({
  name: "botwise.memory.edit",
  input: z.discriminatedUnion("action", [
    z.object({ botId: botIdSchema, action: z.literal("add"), fact: z.string().min(1).max(MAX_NOTE_CHARS) }),
    z.object({ botId: botIdSchema, action: z.literal("forget"), fact: z.string().min(1).max(MAX_NOTE_CHARS) }),
    z.object({ botId: botIdSchema, action: z.literal("undo"), rowId: z.string() }),
  ]),
  output: z.object({ ok: z.literal(true) }),
});

// Opens the bot's Home Chat, creating it the first time; `prompt` is sent as the owner's message.
export const homeChatRpc = defineRpc({
  name: "botwise.chat.home",
  input: z.object({ botId: botIdSchema, prompt: z.string().max(8_000).optional() }),
  output: z.object({ agentId: z.string() }),
});
export const homeHandoffAcknowledgeRpc = defineRpc({ name: "botwise.home.handoff.acknowledge", input: z.object({ botId: botIdSchema, agentId: z.string().uuid(), at: z.string(), note: z.string().trim().min(1).max(2_000) }), output: z.object({ ok: z.literal(true) }) });

export const createFromTemplateRpc = defineRpc({
  name: "botwise.template.create",
  input: z.object({ templateId: z.string(), name: z.string().trim().min(1).max(MAX_NAME_CHARS), avatar: avatarSchema, provider: z.string().min(1), model: z.string().min(1), modeId: z.string().nullable(), thinkingOptionId: z.string().nullable().optional(), providerOptions: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(), delegationNote: z.string().max(240).optional(), cwd: z.string().optional() }),
  output: z.object({ bot: botSchema }),
});

// Starts the scheduler's daemon connection when the app opens; harmless to call often.
export const schedulerPingRpc = defineRpc({ name: "botwise.scheduler.ping", input: z.object({}), output: z.object({ ok: z.literal(true) }) });

export const botAttentionSchema = z.object({
  botId: botIdSchema,
  name: z.string(),
  permission: z.number().int().nonnegative(),
  error: z.number().int().nonnegative(),
  // Conversations that are not archived, including the ones that need you.
  open: z.number().int().nonnegative(),
  // Items waiting on the owner's decision.
  items: z.number().int().nonnegative().default(0),
  avatar: avatarSchema.default({ mascot: DEFAULT_MASCOT, color: DEFAULT_AVATAR_COLOR }),
});
export type BotAttention = z.infer<typeof botAttentionSchema>;

// One open bot chat, for the sidebar's Bot chats section.
export const botChatSchema = z.object({
  agentId: z.string(),
  botId: z.string(),
  botName: z.string(),
  avatar: avatarSchema,
  title: z.string().nullable(),
  // Anything the daemon reports; the client words the ones it knows.
  status: z.string(),
  needsYou: z.enum(["permission", "error"]).nullable(),
  requiresAttention: z.boolean().optional(),
  attentionReason: z.enum(["finished", "error", "permission"]).nullable().optional(),
  updatedAt: z.string(),
  source: z.enum(["app", "env"]),
  // For the row's details line and its tooltip; defaults keep an older server's events readable.
  workspaceId: z.string().nullable().default(null),
  provider: z.string().default(""),
  model: z.string().nullable().default(null),
  pending: z.number().int().nonnegative().default(0),
  waitingOn: z.number().int().nonnegative().default(0),
  // The owner pinned this chat; pinned chats come first, newest pin first, and are never cut from the list.
  pinned: z.boolean().default(false),
  pinnedAt: z.string().nullable().default(null),
  // Set on a row that stands for every tab run of one automation; the row shows one of them (agentId).
  automationId: z.string().nullable().default(null),
  runs: z.number().int().positive().default(1),
  // Every run the row stands for, newest first; a pin or name saved on one of them before the row existed still shows.
  runIds: z.array(z.string()).default([]),
  // Workspaces of that automation's earlier runs other than the row's own (dated weekly workspaces, an old folder),
  // with the newest run in each, so they stay one click from the row.
  olderWorkspaces: z.array(z.object({ workspaceId: z.string(), title: z.string().nullable(), agentId: z.string() })).default([]),
});
export type BotChat = z.infer<typeof botChatSchema>;

// Rename (empty restores the original name) or pin a bot chat in Botwise's lists. For a tab run of an automation the
// name and pin belong to the automation's row, so every run of it shares them.
export const chatPrefsRpc = defineRpc({
  name: "botwise.chat.prefs",
  // runIds: the other runs a row stands for, whose older single-run names and pins move to the row.
  input: z.object({ agentId: z.string().min(1), title: z.string().max(120).optional(), pinned: z.boolean().optional(), runIds: z.array(z.string().min(1)).max(1000).optional() }),
  output: z.object({ ok: z.literal(true) }),
});
export const MAX_SIDEBAR_CHATS = 30;

// Every turned-on bot with its conversation counts, bots that need the owner first. The daemon sees pending
// approvals; the app's agent cache does not. The sidebar filters by the owner's setting.
export const attentionSubscription = defineSubscription({
  name: "botwise.attention",
  input: z.object({}),
  event: z.object({ bots: z.array(botAttentionSchema) }),
});

// The open bot chats for the sidebar's Bot chats section, kept apart from the attention feed: chats change on every
// turn, and the screens that refetch on attention events should not refetch that often. Selection is per subscriber,
// before the cap. `total` counts eligible open chats; the default keeps every chat that needs the owner.
export const chatsSubscription = defineSubscription({
  name: "botwise.chats",
  input: z.object({ sort: z.enum(["attention", "recent"]).default("attention") }),
  event: z.object({ chats: z.array(botChatSchema), total: z.number().int().nonnegative() }),
});

export const sidebarModeSchema = z.enum(["needs-you", "all"]);
export type SidebarMode = z.infer<typeof sidebarModeSchema>;

// What the sidebar list shows. Per device, because it is a layout preference: a phone and a desktop can differ.
export const sidebarSettings = defineSettings({
  id: "sidebar",
  scope: "device",
  version: 4,
  schema: z.object({ show: sidebarModeSchema.default("needs-you"), chatCount: z.number().int().min(1).max(10).default(3), chatSort: z.enum(["attention", "recent"]).default("attention"), muteInactiveChats: z.boolean().default(false), mutedChatOpacity: z.number().int().min(25).max(100).multipleOf(5).default(75) }),
  migrate: (values) => values,
});

export const needs = (bot: BotAttention): number => bot.permission + bot.error + bot.items;

export function needingYou(bots: readonly BotAttention[]): number {
  return bots.filter((bot) => needs(bot) > 0).length;
}

export function botsToShow(bots: readonly BotAttention[], mode: SidebarMode): BotAttention[] {
  return mode === "all" ? [...bots] : bots.filter((bot) => needs(bot) > 0);
}

// What the sidebar item draws. Every state draws at least one row, so the item never disappears while it is
// turned on: "connecting" before the first list, "empty" with no bots, "calm" when nothing needs you in the
// default mode, "list" otherwise.
export type SidebarState = { kind: "connecting" } | { kind: "empty" } | { kind: "calm"; bots: number } | { kind: "list"; bots: BotAttention[] };

export function sidebarState(bots: readonly BotAttention[] | null, mode: SidebarMode): SidebarState {
  if (bots === null) return { kind: "connecting" };
  if (bots.length === 0) return { kind: "empty" };
  const listed = botsToShow(bots, mode);
  return listed.length === 0 ? { kind: "calm", bots: bots.length } : { kind: "list", bots: listed };
}
