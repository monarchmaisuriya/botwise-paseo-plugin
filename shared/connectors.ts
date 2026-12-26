import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// Connectors built into Botwise: Slack (Socket Mode, an outbound WebSocket), GitHub (notifications, polled) and Jira
// Cloud (JQL search, polled). Nothing needs a public URL or another service. One connection of each kind per daemon;
// each bot opts in and says where it listens.
export const CONNECTOR_KINDS = ["slack", "github", "jira"] as const;
export const connectorKindSchema = z.enum(CONNECTOR_KINDS);
export type ConnectorKind = z.infer<typeof connectorKindSchema>;
export const CONNECTOR_NAMES: Record<ConnectorKind, string> = { slack: "Slack", github: "GitHub", jira: "Jira" };

// What a bot listens to on each connector. Off by default.
export const botConnectorsSchema = z.object({
  // privateChannels: channels where every answer goes to the person who asked, by direct message.
  slack: z.object({ on: z.boolean(), ownerCommands: z.boolean().optional(), handle: z.string().max(40), channels: z.array(z.string().max(40)).max(50), privateChannels: z.array(z.string().max(40)).max(50).optional() }).optional(),
  // Up to 10 repos ("owner/name"); a comment line starting with /<handle> asks the bot.
  github: z.object({ on: z.boolean(), handle: z.string().max(40), repos: z.array(z.string().regex(/^[\w.-]+\/[\w.-]+$/)).max(10) }).optional(),
  // Project keys; a comment line starting with /<handle> asks the bot.
  jira: z.object({ on: z.boolean(), handle: z.string().max(40), projects: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{0,19}$/)).min(1).max(20) }).optional(),
});
export type BotConnectors = z.infer<typeof botConnectorsSchema>;

// What the client may see about a connection: never a token, only who it is connected as and the token's last 4.
export const connectionStatusSchema = z.object({
  kind: connectorKindSchema,
  connected: z.boolean(),
  as: z.string().nullable(),
  site: z.string().nullable(),
  hint: z.string().nullable(),
  state: z.enum(["off", "connecting", "live", "error"]),
  error: z.string().nullable(),
  lastEventAt: z.string().nullable(),
  // Slack only: the app was made from an older manifest and the owner has not said it was updated.
  manifestOutdated: z.boolean().default(false),
});
export type ConnectionStatus = z.infer<typeof connectionStatusSchema>;

export const deliverySchema = z.object({
  id: z.string(),
  at: z.string(),
  kind: connectorKindSchema,
  botId: z.string().nullable(),
  from: z.string(),
  where: z.string(),
  text: z.string(),
  outcome: z.enum(["started", "continued", "queued", "not-allowed", "paused", "no-bot", "failed", "ignored"]),
  note: z.string().nullable(),
  agentId: z.string().nullable(),
});
export type Delivery = z.infer<typeof deliverySchema>;
export const MAX_DELIVERIES = 200;

export const inboundEventSchema = z.object({
  kind: connectorKindSchema, thread: z.string().min(1).max(1000), where: z.string().max(1000), url: z.string().max(2000).nullable(),
  senderId: z.string().min(1).max(500), senderName: z.string().max(500), fromOwner: z.boolean(), text: z.string().max(8000),
  handle: z.string().max(100).nullable(), scope: z.string().min(1).max(500),
  // Slack only: the message said "private" or "dm", so its answer goes to the sender by direct message.
  privateAsked: z.boolean().optional(),
});
export const inboxEntrySchema = z.object({
  id: z.string().uuid(), eventId: z.string().min(1).max(2000), account: z.string().min(1).max(1000), kind: connectorKindSchema,
  generation: z.string().uuid().optional(),
  thread: z.string().min(1).max(1000), botId: z.string().nullable(), event: inboundEventSchema.nullable(),
  desiredAgentId: z.string().uuid(), messageId: z.string().uuid(), agentId: z.string().nullable(),
  phase: z.enum(["pending", "creating", "sending", "accepted", "rejected", "unknown"]),
  revision: z.number().int().positive(), at: z.string(), updatedAt: z.string(), note: z.string().max(2000).nullable(),
  acknowledged: z.object({ at: z.string(), reason: z.string().trim().min(1).max(2000) }).optional(),
});
export type InboxEntry = z.infer<typeof inboxEntrySchema>;
export function protectedInbox(entry: InboxEntry): boolean {
  return entry.phase === "pending" || entry.phase === "creating" || entry.phase === "sending" || (entry.phase === "unknown" && !entry.acknowledged);
}
export const acknowledgeInboxSchema = z.object({ id: z.string().uuid(), revision: z.number().int().positive(), reason: z.string().trim().min(1).max(2000) });

export const connectInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("slack"), appToken: z.string().regex(/^xapp-/, "The app-level token starts with xapp-"), botToken: z.string().regex(/^xoxb-/, "The bot token starts with xoxb-"), ownerId: z.string().regex(/^[UW][A-Z0-9]+$/, "Your Slack member ID looks like U0123ABCD") }),
  z.object({ kind: z.literal("github"), mode: z.enum(["gh-cli", "token"]), token: z.string().optional() }),
  z.object({ kind: z.literal("jira"), site: z.string().regex(/^[a-z0-9-]+\.atlassian\.net$/, "Your site looks like yourname.atlassian.net"), email: z.string().email(), token: z.string().min(10) }),
]);
export type ConnectInput = z.infer<typeof connectInputSchema>;

export const connectorsStatusRpc = defineRpc({
  name: "botwise.connectors.status",
  input: z.object({}),
  output: z.object({ connections: z.array(connectionStatusSchema), deliveries: z.array(deliverySchema), inbox: z.array(inboxEntrySchema).default([]) }),
});
export const connectorsAcknowledgeRpc = defineRpc({ name: "botwise.connectors.acknowledge", input: acknowledgeInboxSchema, output: z.object({ ok: z.literal(true) }) });
export const connectorsConnectRpc = defineRpc({ name: "botwise.connectors.connect", input: connectInputSchema, output: z.object({ status: connectionStatusSchema }) });
export const connectorsDisconnectRpc = defineRpc({ name: "botwise.connectors.disconnect", input: z.object({ kind: connectorKindSchema }), output: z.object({ ok: z.literal(true) }) });
export const slackManifestUpdatedRpc = defineRpc({ name: "botwise.connectors.slack.manifest-updated", input: z.object({}), output: z.object({ ok: z.literal(true) }) });
export const slackManifestRpc = defineRpc({ name: "botwise.connectors.slack.manifest", input: z.object({}), output: z.object({ yaml: z.string(), createUrl: z.string() }) });
