import { randomBytes, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { acknowledgeInboxSchema, type ConnectorKind, type Delivery, deliverySchema, type InboxEntry, inboxEntrySchema, inboundEventSchema, MAX_DELIVERIES, protectedInbox } from "../../shared/connectors";

// Connector credentials and state for this daemon, kept in <data>/connectors. The credentials file is readable by the
// owner only (0600) and its contents never leave the plugin server: not to the client, a prompt or a log.
const credentialsSchema = z.object({
  generations: z.record(z.string(), z.string().uuid()).optional(),
  slack: z.object({ appToken: z.string(), botToken: z.string(), teamId: z.string(), botUserId: z.string(), botName: z.string(), ownerId: z.string() }).optional(),
  github: z.object({ mode: z.enum(["gh-cli", "token"]), token: z.string().optional(), login: z.string() }).optional(),
  jira: z.object({ site: z.string(), email: z.string(), token: z.string(), accountId: z.string(), name: z.string() }).optional(),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export const askSchema = z.object({ thread: z.string(), agentId: z.string(), senderId: z.string(), fromOwner: z.boolean(), delivery: z.enum(["public", "dm"]), at: z.string() });
export type Ask = z.infer<typeof askSchema>;
export const ASKS_PER_THREAD = 200;
const ASK_DAYS = 30;

const slackSubscription = z.object({
  generation: z.string(),
  botId: z.string(),
  notify: z.boolean().default(false),
  channels: z.array(z.string()).max(50).default([]),
  questions: z.array(z.object({ channel: z.string(), ts: z.string(), due: z.number() })).max(100).default([]),
  reports: z.array(z.object({ kind: z.enum(["standup", "weekly", "pending"]), time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), last: z.string().optional() })).max(3).default([]),
  follows: z.array(z.object({ id: z.string(), channel: z.string(), ts: z.string(), last: z.string().optional() })).max(20).default([]),
});
export type Subscription = z.infer<typeof slackSubscription>;

const stateSchema = z.object({
  // Recent dedup identities; protected inbox identities survive normal pruning.
  subscriptions: z.array(slackSubscription).default([]),
  slackSeen: z.record(z.string(), z.string()).default({}),
  githubSince: z.string().nullable().default(null),
  // Per GitHub thread / Jira issue: the newest comment already handled.
  seenComments: z.record(z.string(), z.string()).default({}),
  jiraSince: z.string().nullable().default(null),
  // Thread key (slack:<team>:<channel>:<ts>, github:<repo>#<n>, jira:<KEY-1>) -> bot and chat.
  threads: z.record(z.string(), z.object({ botId: z.string(), agentId: z.string(), account: z.string().optional(), confirmed: z.boolean().optional() })).default({}),
  deliveries: z.array(deliverySchema).default([]),
  inbox: z.array(inboxEntrySchema).default([]),
  // One record per message a bot was handed, keyed by the inbox entry id: who asked, in which thread, for which chat,
  // and where the answer goes. Written by dispatch; tools take the ask id, so the model never names a person or place.
  asks: z.record(z.string(), askSchema).default({}),
  // The Slack manifest version the owner last confirmed their app matches.
  slackManifestVersion: z.number().int().nullable().default(null),
});
export type ConnectorState = z.infer<typeof stateSchema>;

export function accountIdentity(credentials: Credentials, kind: ConnectorKind): string | null {
  if (kind === "slack") return credentials.slack ? `slack:${credentials.slack.teamId}:${credentials.slack.ownerId}` : null;
  if (kind === "github") return credentials.github ? `github:${credentials.github.login.toLowerCase()}` : null;
  return credentials.jira ? `jira:${credentials.jira.site}:${credentials.jira.accountId}` : null;
}

export class Vault {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly dir: string) {}

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation, operation);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async read<T>(file: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
    const text = await readFile(join(this.dir, file), "utf8").catch((error: { code?: string }) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    return text === null ? fallback : schema.parse(JSON.parse(text));
  }

  private async write(file: string, value: unknown, mode: number): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const temp = join(this.dir, `${file}.${randomBytes(4).toString("hex")}.tmp`);
    await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { mode });
    await chmod(temp, mode);
    await rename(temp, join(this.dir, file));
  }

  credentials(): Promise<Credentials> {
    return this.read("credentials.json", credentialsSchema, {});
  }

  // Older installations can have a Slack login without a connection ID.
  credentialsForStartup(): Promise<Credentials> {
    return this.run(async () => {
      const current = await this.credentials();
      if (current.slack && !current.generations?.slack) {
        current.generations = { ...current.generations, slack: randomUUID() };
        await this.write("credentials.json", current, 0o600);
      }
      return current;
    });
  }

  setCredentials<K extends ConnectorKind>(kind: K, value: Credentials[K] | undefined): Promise<void> {
    return this.run(async () => {
      const current = await this.credentials();
      const before = accountIdentity(current, kind);
      if (value === undefined) delete current[kind];
      else current[kind] = value;
      if (before !== accountIdentity(current, kind) || !current.generations?.[kind]) current.generations = { ...current.generations, [kind]: randomUUID() };
      await this.write("credentials.json", current, 0o600);
    });
  }

  async updateSubscription<T>(generation: string, botId: string, apply: (settings: Subscription, subscriptions: Subscription[]) => T): Promise<T> {
    return this.updateState(async (state) => {
      const credentials = await this.credentials();
      if (!credentials.slack || credentials.generations?.slack !== generation) throw new Error("Slack connection changed.");
      state.subscriptions = state.subscriptions.filter((row) => row.generation === generation);
      let settings = state.subscriptions.find((row) => row.botId === botId);
      if (!settings) {
        settings = slackSubscription.parse({ generation, botId });
        state.subscriptions.push(settings);
      }
      return apply(settings, state.subscriptions);
    });
  }

  state(): Promise<ConnectorState> {
    return this.read("state.json", stateSchema, stateSchema.parse({}));
  }

  updateState<T>(apply: (state: ConnectorState) => T | Promise<T>): Promise<T> {
    return this.run(async () => {
      const state = await this.state();
      const result = await apply(state);
      state.deliveries = state.deliveries.slice(0, MAX_DELIVERIES);
      const cutoff = Date.now() - 48 * 3_600_000;
      let terminal = 0;
      state.inbox = state.inbox.filter((entry) => protectedInbox(entry) || ++terminal <= 200);
      for (const entry of state.inbox) if (!protectedInbox(entry) && entry.event && Date.parse(entry.updatedAt) < cutoff) { entry.event = null; entry.revision++; }
      const protectedIds = new Set(state.inbox.filter(protectedInbox).map((entry) => entry.eventId));
      pruneAsks(state.asks);
      for (const seen of [state.slackSeen, state.seenComments]) for (const [id, at] of Object.entries(seen)) if (!id.includes("etag:") && Date.parse(at) < cutoff && !protectedIds.has(id)) delete seen[id];
      await this.write("state.json", stateSchema.parse(state), 0o600);
      return result;
    });
  }

  async acceptInbox(input: Pick<InboxEntry, "eventId" | "account" | "kind" | "thread" | "botId"> & { event: z.infer<typeof inboundEventSchema>; rejection?: string }): Promise<{ fresh: boolean; entry: InboxEntry | null }> {
    const event = inboundEventSchema.parse(input.event);
    return this.updateState(async (state) => {
      const generation = (await this.credentials()).generations?.[input.kind];
      const existing = state.inbox.find((entry) => entry.eventId === input.eventId);
      if (existing) return { fresh: false, entry: existing };
      const seen = input.kind === "slack" ? state.slackSeen : state.seenComments;
      if (seen[input.eventId]) return { fresh: false, entry: null };
      const prefix = input.kind === "github" ? `${input.account}:${event.scope.toLowerCase()}:` : `${input.account}:`;
      const suffix = input.eventId.startsWith(prefix) ? input.eventId.slice(prefix.length) : null;
      const legacy = suffix ? (input.kind === "slack" ? suffix : `${input.kind}:${suffix}`) : null;
      // Old seen records have no account scope. Conservatively retain their meaning across account changes,
      // but do not extend their lifetime or create broad legacy marks for genuinely new identities.
      if (legacy && seen[legacy]) { seen[input.eventId] = seen[legacy]; return { fresh: false, entry: null }; }
      if (!input.eventId.trim() || !input.account.trim()) throw new Error("Connector acceptance requires a stable event and account identity.");
      const protectedEntries = state.inbox.filter(protectedInbox);
      if (protectedEntries.length >= 200 || protectedEntries.filter((entry) => entry.thread === input.thread && entry.account === input.account).length >= 20) throw new Error("Connector inbox capacity reached (20 protected per thread, 200 overall). Inspect or acknowledge unknown entries before accepting more.");
      const now = new Date().toISOString();
      const entry: InboxEntry = { id: randomUUID(), eventId: input.eventId, account: input.account, generation, kind: input.kind, thread: input.thread, botId: input.botId, event, desiredAgentId: randomUUID(), messageId: randomUUID(), agentId: null, phase: input.rejection ? "rejected" : "pending", revision: 1, at: now, updatedAt: now, note: input.rejection ?? null };
      state.inbox.unshift(entry);
      (input.kind === "slack" ? state.slackSeen : state.seenComments)[input.eventId] = now;
      return { fresh: true, entry };
    });
  }

  recoverInbox(): Promise<void> {
    return this.updateState((state) => {
      for (const entry of state.inbox) if (entry.phase === "creating" || entry.phase === "sending") {
        if (entry.phase === "creating" && entry.botId && !state.threads[entry.thread]) state.threads[entry.thread] = { botId: entry.botId, agentId: entry.desiredAgentId, account: entry.account, confirmed: false };
        entry.phase = "unknown";
        entry.note = "Interrupted host handoff. The effect may exist; it will not be replayed. Inspect the exact agent before acknowledging tracking.";
        entry.updatedAt = new Date().toISOString();
        entry.revision++;
      }
    });
  }

  acknowledgeInbox(input: z.infer<typeof acknowledgeInboxSchema>): Promise<void> {
    const request = acknowledgeInboxSchema.parse(input);
    return this.updateState((state) => {
      const entry = state.inbox.find((candidate) => candidate.id === request.id);
      if (!entry || entry.revision !== request.revision) throw new Error("Connector entry changed. Refresh before acknowledging; your reason has not been saved.");
      if (entry.phase !== "unknown" || entry.acknowledged) throw new Error("Only an unresolved unknown connector entry can be acknowledged.");
      if (entry.botId && !state.threads[entry.thread]) state.threads[entry.thread] = { botId: entry.botId, agentId: entry.agentId ?? entry.desiredAgentId, account: entry.account, confirmed: false };
      entry.acknowledged = { at: new Date().toISOString(), reason: request.reason };
      entry.revision++;
    });
  }

  record(delivery: Omit<Delivery, "id" | "at">): Promise<void> {
    return this.updateState((state) => {
      state.deliveries.unshift({ ...delivery, text: delivery.text.slice(0, 300), id: randomBytes(5).toString("hex"), at: new Date().toISOString() });
    });
  }

  async forget(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true });
  }
}

// Asks older than 30 days are dropped, and each thread keeps its newest 200.
function pruneAsks(asks: Record<string, Ask>): void {
  const cutoff = Date.now() - ASK_DAYS * 24 * 3_600_000;
  const byThread = new Map<string, Array<[string, Ask]>>();
  for (const [id, ask] of Object.entries(asks)) {
    if (Date.parse(ask.at) < cutoff) { delete asks[id]; continue; }
    byThread.set(ask.thread, [...(byThread.get(ask.thread) ?? []), [id, ask]]);
  }
  for (const rows of byThread.values()) for (const [id] of rows.sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(ASKS_PER_THREAD)) delete asks[id];
}

// Never show more of a secret than its last four characters.
export function hint(secret: string | undefined): string | null {
  return secret && secret.length > 8 ? `…${secret.slice(-4)}` : null;
}
