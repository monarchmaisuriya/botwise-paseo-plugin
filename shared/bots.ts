import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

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

// Where a binding came from. "app": the owner started the chat in Paseo. "env": the agent was started
// with PASEO_BOT, for example by a Hub trigger reading Slack or GitHub text; its memory is read-only.
export type BindingSource = "app" | "env";

export const botIdSchema = z.string().regex(/^[a-z0-9-]{1,40}-[a-z2-7]{6}$/, "Expected a bot id such as scout-k3m2xq");
export const fileKindSchema = z.enum(["soul", "memory"]);
export type FileKind = z.infer<typeof fileKindSchema>;

export const botSchema = z.object({
  id: botIdSchema,
  name: z.string().trim().min(1, "Name is required").max(MAX_NAME_CHARS),
  purpose: z.string().trim().max(MAX_PURPOSE_CHARS),
  provider: z.string().min(1, "Pick a provider"),
  model: z.string().min(1, "Pick a model"),
  modeId: z.string().min(1).nullable(),
  cwd: z.string().min(1, "Pick a working folder"),
  enabled: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Bot = z.infer<typeof botSchema>;

export const botInputSchema = botSchema.pick({ name: true, purpose: true, provider: true, model: true, modeId: true, cwd: true, enabled: true }).extend({
  id: botIdSchema.optional(),
  // First instructions, used only when creating a bot (for example from a template).
  soul: z.string().max(MAX_FILE_CHARS).optional(),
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
});
export type PermissionSummary = z.infer<typeof permissionSummarySchema>;

export const conversationSchema = z.object({
  agentId: z.string(),
  workspaceId: z.string().nullable(),
  title: z.string().nullable(),
  status: z.enum(["initializing", "idle", "running", "error", "closed"]),
  needsYou: z.enum(["permission", "error"]).nullable(),
  archived: z.boolean(),
  updatedAt: z.string(),
  source: z.enum(["app", "env"]),
  requests: z.array(permissionSummarySchema),
  lastError: z.string().nullable(),
});
export type Conversation = z.infer<typeof conversationSchema>;

export const botSummarySchema = z.object({
  bot: botSchema,
  conversations: z.array(conversationSchema),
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

export const saveFileRpc = defineRpc({
  name: "botwise.file.save",
  input: z.object({ botId: botIdSchema, file: fileKindSchema, text: z.string(), revision: z.string() }),
  output: z.object({ revision: z.string() }),
});

export const removeBotRpc = defineRpc({
  name: "botwise.remove",
  input: z.object({ botId: botIdSchema }),
  output: z.object({ trashedTo: z.string() }),
});

export const startChatRpc = defineRpc({
  name: "botwise.chat.start",
  input: z.object({ botId: botIdSchema, prompt: z.string().optional() }),
  output: z.object({ agentId: z.string(), workspaceId: z.string().nullable() }),
});

export const providerOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  supported: z.boolean(),
  note: z.string().nullable(),
  modes: z.array(z.object({ id: z.string(), label: z.string() })),
  models: z.array(z.object({ id: z.string(), label: z.string() })),
  defaultModel: z.string().nullable(),
});
export type ProviderOption = z.infer<typeof providerOptionSchema>;

export const listProvidersRpc = defineRpc({
  name: "botwise.providers",
  input: z.object({}),
  output: z.object({ providers: z.array(providerOptionSchema) }),
});

export const respondPermissionRpc = defineRpc({
  name: "botwise.permission.respond",
  input: z.object({ agentId: z.string().min(1), requestId: z.string().min(1), behavior: z.enum(["allow", "deny"]), actionId: z.string().optional() }),
  output: z.object({ ok: z.literal(true) }),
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

export const templateSchema = z.object({ id: z.string(), name: z.string(), purpose: z.string(), soul: z.string() });
export type BotTemplate = z.infer<typeof templateSchema>;

export const templatesRpc = defineRpc({
  name: "botwise.templates",
  input: z.object({}),
  output: z.object({ templates: z.array(templateSchema) }),
});

export const hubSourceSchema = z.enum(["slack", "github", "linear", "schedule", "webhook"]);
export type HubSource = z.infer<typeof hubSourceSchema>;

export const hubTriggerRpc = defineRpc({
  name: "botwise.hub.trigger",
  input: z.object({ botId: botIdSchema, source: hubSourceSchema }),
  output: z.object({ fileName: z.string(), yaml: z.string() }),
});

export const botAttentionSchema = z.object({
  botId: botIdSchema,
  name: z.string(),
  permission: z.number().int().nonnegative(),
  error: z.number().int().nonnegative(),
  // Conversations that are not archived, including the ones that need you.
  open: z.number().int().nonnegative(),
});
export type BotAttention = z.infer<typeof botAttentionSchema>;

// Every turned-on bot with its conversation counts, bots that need the owner first. The daemon sees pending
// approvals; the app's agent cache does not. The sidebar filters by the owner's setting.
export const attentionSubscription = defineSubscription({
  name: "botwise.attention",
  input: z.object({}),
  event: z.object({ bots: z.array(botAttentionSchema) }),
});

export const sidebarModeSchema = z.enum(["needs-you", "all"]);
export type SidebarMode = z.infer<typeof sidebarModeSchema>;

// What the sidebar list shows. Per device, because it is a layout preference: a phone and a desktop can differ.
export const sidebarSettings = defineSettings({
  id: "sidebar",
  scope: "device",
  version: 1,
  schema: z.object({ show: sidebarModeSchema.default("needs-you") }),
});

export function needingYou(bots: readonly BotAttention[]): number {
  return bots.filter((bot) => bot.permission + bot.error > 0).length;
}

export function botsToShow(bots: readonly BotAttention[], mode: SidebarMode): BotAttention[] {
  return mode === "all" ? [...bots] : bots.filter((bot) => bot.permission + bot.error > 0);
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
