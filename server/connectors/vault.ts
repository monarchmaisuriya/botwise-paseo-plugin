import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { type Delivery, deliverySchema, MAX_DELIVERIES } from "../../shared/connectors";

// Connector credentials and state for this daemon, kept in <data>/connectors. The credentials file is readable by the
// owner only (0600) and its contents never leave the plugin server: not to the client, a prompt or a log.
const credentialsSchema = z.object({
  slack: z.object({ appToken: z.string(), botToken: z.string(), teamId: z.string(), botUserId: z.string(), botName: z.string(), ownerId: z.string() }).optional(),
  github: z.object({ mode: z.enum(["gh-cli", "token"]), token: z.string().optional(), login: z.string() }).optional(),
  jira: z.object({ site: z.string(), email: z.string(), token: z.string(), accountId: z.string(), name: z.string() }).optional(),
});
export type Credentials = z.infer<typeof credentialsSchema>;

const stateSchema = z.object({
  // Slack event ids seen in the last day, so a redelivered envelope never starts work twice.
  slackSeen: z.record(z.string(), z.string()).default({}),
  githubSince: z.string().nullable().default(null),
  // Per GitHub thread / Jira issue: the newest comment already handled.
  seenComments: z.record(z.string(), z.string()).default({}),
  jiraSince: z.string().nullable().default(null),
  // Thread key (slack:<team>:<channel>:<ts>, github:<repo>#<n>, jira:<KEY-1>) -> bot and chat.
  threads: z.record(z.string(), z.object({ botId: z.string(), agentId: z.string() })).default({}),
  deliveries: z.array(deliverySchema).default([]),
});
export type ConnectorState = z.infer<typeof stateSchema>;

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

  setCredentials<K extends keyof Credentials>(kind: K, value: Credentials[K] | undefined): Promise<void> {
    return this.run(async () => {
      const current = await this.credentials();
      if (value === undefined) delete current[kind];
      else current[kind] = value;
      await this.write("credentials.json", current, 0o600);
    });
  }

  state(): Promise<ConnectorState> {
    return this.read("state.json", stateSchema, stateSchema.parse({}));
  }

  updateState<T>(apply: (state: ConnectorState) => T): Promise<T> {
    return this.run(async () => {
      const state = await this.state();
      const result = apply(state);
      state.deliveries = state.deliveries.slice(0, MAX_DELIVERIES);
      await this.write("state.json", state, 0o600);
      return result;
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

// Never show more of a secret than its last four characters.
export function hint(secret: string | undefined): string | null {
  return secret && secret.length > 8 ? `…${secret.slice(-4)}` : null;
}
