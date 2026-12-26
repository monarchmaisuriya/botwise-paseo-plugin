import { execCommand, type PluginHandlerContext } from "@getpaseo/plugin/server";
import type { Bot } from "../../shared/bots";
import { CONNECTOR_NAMES, type ConnectInput, type ConnectionStatus, type ConnectorKind } from "../../shared/connectors";
import type { BotStore } from "../store";
import { type GithubComment, githubReply, githubRequest, githubToEvent } from "./github";
import { type JiraAuth, type JiraComment, jiraReply, jiraRequest, jiraToEvent } from "./jira";
import { drainInbox, type InboundEvent, route } from "./router";
import { BUTTON_TEXT_MAX, buttonBlocks, neutralizeSlack, SLACK_MANIFEST_VERSION, type SlackAction, SlackSocket, slackDm, slackUpdate, slackIdentity, slackReply, slackToAction, slackToEvent } from "./slack";
import { SlackOperations } from "./slack-operations";
import { accountIdentity, type Ask, type Credentials, hint, Vault } from "./vault";

type PaseoApi = PluginHandlerContext["paseo"];
type Fetch = typeof fetch;

export const POLL_MS = 60_000;
const BACKFILL_MS = 24 * 3_600_000;

type Live = { state: ConnectionStatus["state"]; error: string | null; lastEventAt: string | null };

// Owns the three connections: opens Slack's socket, polls GitHub and Jira while any bot listens there, routes what
// arrives, and posts the bots' replies. Everything runs in the plugin server process.
export class Connectors {
  private live: Record<ConnectorKind, Live> = { slack: { state: "off", error: null, lastEventAt: null }, github: { state: "off", error: null, lastEventAt: null }, jira: { state: "off", error: null, lastEventAt: null } };
  private slack: SlackSocket | null = null;
  private operations: SlackOperations | null = null;
  private slackUsers = new Map<string, string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private paseoApi: PaseoApi | null = null;
  // Comment ids Botwise posted itself, so its replies never wake a bot.
  private posted = new Set<string>();

  constructor(
    private readonly deps: {
      vault: Vault;
      bots: BotStore;
      notify(title: string, body: string): void;
      log(line: string): void;
      fetcher?: Fetch;
      // Handles a button click, already checked to come from the connected Slack team. Set by the plugin entry.
      // fromOwner compares Slack's own user field with the connected owner; the plugin entry passes its Paseo handle.
      onAction?(action: SlackAction & { fromOwner: boolean }, paseo: PaseoApi | null): Promise<void>;
      openSocket?: (url: string) => ConstructorParameters<typeof SlackSocket>[0] extends { open(url: string): infer S } ? S : never;
    },
  ) {}

  private get fetcher(): Fetch {
    return this.deps.fetcher ?? fetch;
  }

  private started = false;
  private stopped = false;

  // Background work never throws into the process: a failure is logged and shown on the connector.
  private background(task: () => Promise<unknown>, kind?: ConnectorKind): void {
    void task().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      this.deps.log(`botwise: connectors: ${message}`);
      if (kind) this.live[kind] = { ...this.live[kind], state: "error", error: message };
    });
  }

  connect(paseo: PaseoApi): void {
    if (this.stopped) return;
    this.paseoApi = paseo;
    if (this.started) return;
    this.started = true;
    this.background(async () => {
      try {
        await this.start();
      } catch (error) {
        // Try again on the next connection.
        this.started = false;
        throw error;
      }
    });
  }

  async start(): Promise<void> {
    if (this.stopped) return;
    await this.deps.vault.recoverInbox();
    if (this.stopped) return;
    const credentials = await this.deps.vault.credentialsForStartup();
    if (this.stopped) return;
    if (credentials.slack && !this.slack) this.startSlack(credentials.slack, credentials.generations?.slack);
    if (credentials.github) this.live.github.state = "live";
    if (credentials.jira) this.live.jira.state = "live";
    await drainInbox(this.routeDeps());
    if (this.stopped) return;
    this.timer ??= setInterval(() => this.background(() => this.poll()), POLL_MS);
  }

  stop(): void {
    this.stopped = true;
    this.slack?.stop();
    this.slack = null;
    this.operations = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private routeDeps() {
    return { bots: this.deps.bots, vault: this.deps.vault, paseo: () => this.paseoApi, log: this.deps.log };
  }

  private async handle(event: InboundEvent): Promise<void> {
    this.live[event.kind].lastEventAt = new Date().toISOString();
    await route(this.routeDeps(), event);
  }

  // --- Slack ------------------------------------------------------------------------------------------------------

  private startSlack(config: NonNullable<Credentials["slack"]>, generation?: string): void {
    if (this.stopped) return;
    const open = this.deps.openSocket ?? ((url: string) => new WebSocket(url) as never);
    if (!generation) throw new Error("Slack connection ID missing. Reconnect Slack.");
    const operations: SlackOperations = new SlackOperations({
      config, generation, bots: this.deps.bots, vault: this.deps.vault, host: () => this.paseoApi,
      current: () => this.operations === operations, fetcher: this.fetcher, githubToken: (auth) => this.githubToken(auth),
    });
    this.operations = operations;
    const socket: SlackSocket = new SlackSocket({
      appToken: config.appToken,
      fetcher: this.fetcher,
      open,
      onState: (state, error) => {
        this.live.slack = { ...this.live.slack, state, error: error ?? null };
        // "error" is only reported when the socket gives up; drops it retries show as "connecting".
        if (state === "error" && error) this.deps.notify("Slack connector stopped", error);
      },
      onEvent: (_envelope, payload) => socket === this.slack && this.background(() => this.onSlackPayload(config, payload), "slack"),
      onAction: (_envelope, payload) => socket === this.slack && this.background(() => this.onSlackAction(config, payload)),
    });
    this.slack = socket;
    socket.start();
  }

  private async slackName(botToken: string, id: string): Promise<string> {
    const cached = this.slackUsers.get(id);
    if (cached) return cached;
    const response = await this.fetcher(`https://slack.com/api/users.info?user=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${botToken}` } }).catch(() => null);
    const json = (await response?.json().catch(() => null)) as { ok?: boolean; user?: { real_name?: string; name?: string } } | null;
    const name = json?.ok ? (json.user?.real_name || json.user?.name || id) : id;
    this.slackUsers.set(id, name);
    return name;
  }

  async onSlackPayload(config: NonNullable<Credentials["slack"]>, payload: Record<string, unknown>): Promise<void> {
    if (await this.operations?.receive(payload)) return;
    // Filter first, so channel chatter costs no file write and no user lookup.
    const state = await this.deps.vault.state();
    const userId = ((payload.event as { user?: string } | undefined)?.user) ?? "";
    let name = userId;
    const parsed = slackToEvent(payload as never, { botUserId: config.botUserId, ownerId: config.ownerId, userName: () => userId, knownThread: (key) => Boolean(state.threads[key]) });
    if (!parsed) return;
    const eventId = typeof payload.event_id === "string" ? payload.event_id.trim() : "";
    if (!eventId) throw new Error("Slack event has no stable event_id; it was not accepted.");
    if (payload.team_id !== config.teamId) throw new Error("Slack event team does not match the connected account.");
    const account = accountIdentity({ slack: config }, "slack")!;
    const identity = `${account}:${eventId}`;
    if (state.slackSeen[identity] || state.inbox.some((entry) => entry.eventId === identity)) return;
    if (userId) name = await this.slackName(config.botToken, userId);
    await this.handle({ ...parsed, senderName: name, eventId: identity, account });
  }

  // Button clicks: the team must be the connected one; who clicked is decided by each action's own owner check.
  async onSlackAction(config: NonNullable<Credentials["slack"]>, payload: Record<string, unknown>): Promise<void> {
    const action = slackToAction(payload);
    if (!action) return;
    if (action.teamId !== config.teamId) {
      this.deps.log(`botwise: slack action from another team ignored`);
      return;
    }
    if (action.value === "home:refresh" || action.value.startsWith("operation:")) return this.operations?.action(action);
    if (!this.deps.onAction) return;
    await this.deps.onAction({ ...action, fromOwner: action.userId === config.ownerId }, this.paseoApi);
  }

  // --- GitHub and Jira polling ---------------------------------------------------------------------------------------

  private ghToken: { value: string; at: number } | null = null;

  private async githubToken(config: NonNullable<Credentials["github"]>): Promise<string> {
    if (config.mode === "token" && config.token) return config.token;
    if (this.ghToken && Date.now() - this.ghToken.at < 5 * 60_000) return this.ghToken.value;
    // The daemon's PATH may not include Homebrew, so the usual install places are tried too.
    for (const gh of ["gh", "/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"]) {
      const result = await execCommand(gh, ["auth", "token"], { timeout: 10_000 }).catch(() => null);
      const token = result?.stdout.trim();
      if (token) {
        this.ghToken = { value: token, at: Date.now() };
        return token;
      }
    }
    throw new Error("The GitHub CLI has no login here. Run gh auth login, or connect with a token.");
  }

  async progress(botId: string, agentId: string, signalId: string, status: string) {
    await this.operations?.progress(botId, agentId, signalId, status);
  }

  async poll(now = Date.now()): Promise<void> {
    if (this.polling || !this.paseoApi) return;
    this.polling = true;
    try {
      await drainInbox(this.routeDeps());
      const [credentials, bots] = await Promise.all([this.deps.vault.credentials(), this.deps.bots.list()]);
      const on = (kind: "github" | "jira") => bots.filter((bot) => bot.enabled && bot.connectors[kind]?.on);
      await this.operations?.tick(now).catch((error: unknown) => this.fail("slack", error));
      if (credentials.github && on("github").length) await this.pollGithub(credentials.github, on("github"), now).then(() => (this.live.github = { ...this.live.github, state: "live", error: null }), (error: unknown) => this.fail("github", error));
      if (credentials.jira && on("jira").length) await this.pollJira(credentials.jira, on("jira"), now).then(() => (this.live.jira = { ...this.live.jira, state: "live", error: null }), (error: unknown) => this.fail("jira", error));
    } finally {
      this.polling = false;
    }
  }

  private fail(kind: ConnectorKind, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    const was = this.live[kind].error;
    this.live[kind] = { ...this.live[kind], state: "error", error: message };
    this.deps.log(`botwise: ${kind} poll failed: ${message}`);
    if (was !== message && /refused|login/.test(message)) this.deps.notify(`${CONNECTOR_NAMES[kind]} connector needs attention`, message);
  }

  // Each repo is polled on its own, so one repo without access does not stop the rest. Pages are followed (up to 5
  // of 100); the cursor only moves past what was read.
  private async pollGithub(config: NonNullable<Credentials["github"]>, bots: Bot[], now: number): Promise<void> {
    const token = await this.githubToken(config);
    const repos = [...new Set(bots.flatMap((bot) => bot.connectors.github?.repos ?? []).map((repo) => repo.toLowerCase()))];
    const state = await this.deps.vault.state();
    const sinceMs = Math.max(Date.parse(state.githubSince ?? new Date(now).toISOString()), now - BACKFILL_MS) - 120_000;
    const since = new Date(sinceMs).toISOString();
    const etags: Record<string, string> = {};
    const problems: string[] = [];
    let cursor = now;
    for (const repo of repos) {
      const key = `github-etag:${repo}`;
      try {
        let path: string | null = `/repos/${repo}/issues/comments?since=${encodeURIComponent(since)}&sort=updated&direction=asc&per_page=100`;
        for (let page = 0; path && page < 5; page++) {
          const result: Awaited<ReturnType<typeof githubRequest<GithubComment[]>>> = await githubRequest<GithubComment[]>(this.fetcher, token, path, page === 0 ? { etag: state.seenComments[key] } : {});
          if (page === 0 && result.etag) etags[key] = result.etag;
          for (const comment of result.data ?? []) {
            if (!Number.isSafeInteger(comment.id) || comment.id <= 0) throw new Error("GitHub comment has no stable identity; poll cursor was not advanced.");
            const account = accountIdentity({ github: config }, "github")!;
            const id = `${account}:${repo}:${comment.id}`;
            // An edit makes an old comment "updated"; only comments written since the last poll ask a bot.
            const current = await this.deps.vault.state();
            if (this.posted.has(`github:${comment.id}`) || current.seenComments[id] || current.inbox.some((entry) => entry.eventId === id) || Date.parse(comment.created_at) < sinceMs) continue;
            const event = githubToEvent(repo, comment, config.login);
            if (event) await this.handle({ ...event, eventId: id, account });
          }
          path = result.next;
          if (path && page === 4) {
            delete etags[key];
            const last = result.data?.at(-1);
            if (last) cursor = Math.min(cursor, Date.parse(last.updated_at));
          }
        }
      } catch (error) {
        if (/refused the login|rate limiting/.test(String(error))) throw error;
        problems.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (problems.length) throw new Error(problems.join(" "));
    await this.deps.vault.updateState((next) => {
      next.githubSince = new Date(cursor).toISOString();
      for (const repo of repos) if (!etags[`github-etag:${repo}`]) delete next.seenComments[`github-etag:${repo}`];
      for (const key of Object.keys(next.seenComments)) if (key.startsWith("github-etag:") && !repos.includes(key.slice(12))) delete next.seenComments[key];
      Object.assign(next.seenComments, etags);
      prune(next.seenComments, now);
    });
  }

  private async pollJira(config: NonNullable<Credentials["jira"]>, bots: Bot[], now: number): Promise<void> {
    const auth: JiraAuth = { site: config.site, email: config.email, token: config.token };
    const projects = [...new Set(bots.flatMap((bot) => bot.connectors.jira?.projects ?? []))];
    if (!projects.length) return;
    const state = await this.deps.vault.state();
    const since = new Date(Math.max(Date.parse(state.jiraSince ?? new Date(now).toISOString()), now - BACKFILL_MS) - 120_000);
    // A relative time ("-5m"), because JQL reads absolute times in the Jira user's own time zone.
    const minutes = Math.max(1, Math.ceil((now - since.getTime()) / 60_000));
    type Issue = { key: string; fields: { summary?: string; project?: { key: string } } };
    const issues: Issue[] = [];
    let pageToken: string | undefined;
    // Up to 4 pages of 50 issues (https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/).
    for (let page = 0; page < 4; page++) {
      const search: { issues: Issue[]; nextPageToken?: string } = await jiraRequest<{ issues: Issue[]; nextPageToken?: string }>(this.fetcher, auth, "/rest/api/3/search/jql", {
        method: "POST",
        body: { jql: `project in (${projects.map((key) => `"${key}"`).join(", ")}) AND updated >= -${minutes}m ORDER BY updated ASC`, fields: ["summary", "project"], maxResults: 50, ...(pageToken ? { nextPageToken: pageToken } : {}) },
      });
      issues.push(...search.issues);
      pageToken = search.nextPageToken;
      if (!pageToken) break;
    }
    for (const issue of issues) {
      // The newest 50 comments, handled oldest first.
      const comments = await jiraRequest<{ comments: JiraComment[] }>(this.fetcher, auth, `/rest/api/3/issue/${issue.key}/comment?orderBy=-created&maxResults=50`);
      for (const comment of comments.comments.reverse()) {
        if (!comment.id?.trim()) throw new Error("Jira comment has no stable identity; poll cursor was not advanced.");
        const account = accountIdentity({ jira: config }, "jira")!;
        const id = `${account}:${comment.id}`;
        const current = await this.deps.vault.state();
        if (this.posted.has(`jira:${comment.id}`) || current.seenComments[id] || current.inbox.some((entry) => entry.eventId === id) || Date.parse(comment.created) < since.getTime()) continue;
        const event = jiraToEvent(config.site, issue, comment, config.accountId);
        if (event) await this.handle({ ...event, eventId: id, account });
      }
    }
    await this.deps.vault.updateState((next) => {
      if (!pageToken) next.jiraSince = new Date(now).toISOString();
      prune(next.seenComments, now);
    });
  }

  // --- Replies, connect, status ---------------------------------------------------------------------------------------

  // The ask Botwise recorded for this exact chat and thread; the chat's metadata alone is not trusted.
  async askFor(thread: string, askId: string, agentId: string): Promise<Ask> {
    const state = await this.deps.vault.state();
    const owner = state.threads[thread];
    if (!owner || owner.agentId !== agentId || owner.confirmed === false) throw new Error("This chat was not started from that place by Botwise, so it cannot reply there.");
    const ask = state.asks[askId];
    if (!ask || ask.thread !== thread || ask.agentId !== agentId) throw new Error("That ask id is not one of this chat's messages. Use the ask id from the message header you are answering.");
    return ask;
  }

  // Posts only to a thread Botwise itself started this exact chat for, and only where that message's ask says: in the
  // thread, or by direct message to the person who asked. A direct message that fails is never posted publicly.
  async reply(thread: string, askId: string, agentId: string, text: string, botName: string): Promise<void> {
    const ask = await this.askFor(thread, askId, agentId);
    const owner = (await this.deps.vault.state()).threads[thread]!;
    const credentials = await this.deps.vault.credentials();
    const kind = thread.split(":")[0] as ConnectorKind;
    if (owner.account && owner.account !== accountIdentity(credentials, kind)) throw new Error("This thread belongs to a different connection account.");
    const signed = `${text.trim()}\n\n— ${botName} (Botwise)`;
    if (thread.startsWith("slack:")) {
      if (!credentials.slack) throw new Error("Slack is not connected any more.");
      const [, , channel, ts] = thread.split(":");
      if (ask.delivery === "dm") await slackDm(this.fetcher, credentials.slack.botToken, ask.senderId, `Re: your message in <#${channel}>\n\n${signed}`);
      else await slackReply(this.fetcher, credentials.slack.botToken, channel, ts === "dm" ? null : ts, signed);
    } else if (thread.startsWith("github:")) {
      if (!credentials.github) throw new Error("GitHub is not connected any more.");
      await this.markPosted(`github:${await githubReply(this.fetcher, await this.githubToken(credentials.github), thread, signed)}`);
    } else if (thread.startsWith("jira:")) {
      if (!credentials.jira) throw new Error("Jira is not connected any more.");
      await this.markPosted(`jira:${await jiraReply(this.fetcher, credentials.jira, thread, signed)}`);
    } else throw new Error("This chat has no place to reply to.");
  }

  // --- Slack messages for the owner's decisions ----------------------------------------------------------------------

  private async slackConfig(): Promise<NonNullable<Credentials["slack"]>> {
    const slack = (await this.deps.vault.credentials()).slack;
    if (!slack) throw new Error("Slack is not connected.");
    return slack;
  }

  // A direct message to the connected owner, with buttons when given. Decisions are never posted in a channel.
  async dmOwner(text: string, buttons?: Parameters<typeof buttonBlocks>[1]): Promise<{ channel: string; ts: string }> {
    const slack = await this.slackConfig();
    return slackDm(this.fetcher, slack.botToken, slack.ownerId, text, buttons ? buttonBlocks(text, buttons) : undefined);
  }

  async dmUser(userId: string, text: string): Promise<void> {
    const slack = await this.slackConfig();
    await slackDm(this.fetcher, slack.botToken, userId, text);
  }

  // Replaces a message's text and removes its buttons.
  async settle(channel: string, ts: string, text: string): Promise<void> {
    const slack = await this.slackConfig();
    await slackUpdate(this.fetcher, slack.botToken, channel, ts, text, [{ type: "section", text: { type: "mrkdwn", text: neutralizeSlack(text).slice(0, BUTTON_TEXT_MAX) } }]);
  }

  // Botwise's own comments are posted as the owner, so they are marked seen (in memory and on disk) to never wake a bot.
  private async markPosted(id: string): Promise<void> {
    this.posted.add(id);
    await this.deps.vault.updateState((state) => void (state.seenComments[id] = new Date().toISOString()));
  }

  async connectWith(input: ConnectInput): Promise<ConnectionStatus> {
    this.ghToken = null;
    if (input.kind === "slack") {
      const who = await slackIdentity(this.fetcher, input.botToken, input.appToken);
      await this.deps.vault.setCredentials("slack", { appToken: input.appToken, botToken: input.botToken, teamId: who.teamId, botUserId: who.botUserId, botName: who.botName, ownerId: input.ownerId });
      this.slack?.stop();
      this.slack = null;
      this.operations = null;
      // An app made now was made from this version's manifest.
      await this.deps.vault.updateState((state) => void (state.slackManifestVersion = SLACK_MANIFEST_VERSION));
      const connected = await this.deps.vault.credentials();
      this.startSlack(connected.slack!, connected.generations?.slack);
    } else if (input.kind === "github") {
      const config = { mode: input.mode, ...(input.mode === "token" ? { token: input.token } : {}), login: "" };
      const token = await this.githubToken(config as never);
      const user = await githubRequest<{ login: string }>(this.fetcher, token, "/user");
      await this.deps.vault.setCredentials("github", { ...config, login: user.data!.login });
      await this.deps.vault.updateState((state) => void (state.githubSince = new Date().toISOString()));
      this.live.github = { state: "live", error: null, lastEventAt: null };
    } else {
      const me = await jiraRequest<{ accountId: string; displayName: string }>(this.fetcher, input, "/rest/api/3/myself");
      await this.deps.vault.setCredentials("jira", { site: input.site, email: input.email, token: input.token, accountId: me.accountId, name: me.displayName });
      await this.deps.vault.updateState((state) => void (state.jiraSince = new Date().toISOString()));
      this.live.jira = { state: "live", error: null, lastEventAt: null };
    }
    await drainInbox(this.routeDeps());
    return (await this.status()).find((status) => status.kind === input.kind)!;
  }

  async disconnect(kind: ConnectorKind): Promise<void> {
    if (kind === "slack") {
      this.slack?.stop();
      this.slack = null;
      this.operations = null;
    }
    await this.deps.vault.setCredentials(kind, undefined);
    await this.deps.vault.updateState((state) => {
      if (kind === "slack") state.subscriptions = [];
      for (const entry of state.inbox) if (entry.kind === kind && ["pending", "creating", "sending"].includes(entry.phase)) {
        entry.phase = entry.phase === "pending" ? "rejected" : "unknown";
        entry.note = entry.phase === "rejected" ? "Disconnected before dispatch. No host call was made." : "Disconnected during host handoff. The effect may exist; no automatic replay.";
        entry.revision++;
        entry.updatedAt = new Date().toISOString();
      }
    });
    this.live[kind] = { state: "off", error: null, lastEventAt: null };
  }

  async deliveries() {
    return (await this.deps.vault.state()).deliveries.slice(0, 40);
  }

  async inbox() {
    await this.deps.vault.updateState(() => undefined);
    return (await this.deps.vault.state()).inbox;
  }

  async acknowledge(input: Parameters<Vault["acknowledgeInbox"]>[0]): Promise<void> {
    await this.deps.vault.acknowledgeInbox(input);
    await drainInbox(this.routeDeps());
  }

  async manifestUpdated(): Promise<void> {
    await this.deps.vault.updateState((state) => void (state.slackManifestVersion = SLACK_MANIFEST_VERSION));
  }

  async status(): Promise<ConnectionStatus[]> {
    const credentials = await this.deps.vault.credentials();
    const manifestOutdated = (await this.deps.vault.state()).slackManifestVersion !== SLACK_MANIFEST_VERSION;
    const slack = credentials.slack;
    const github = credentials.github;
    const jira = credentials.jira;
    return [
      { kind: "slack", connected: Boolean(slack), as: slack ? `@${slack.botName}` : null, site: null, hint: hint(slack?.botToken), ...this.live.slack, state: slack ? this.live.slack.state : "off", manifestOutdated: Boolean(slack) && manifestOutdated },
      { kind: "github", connected: Boolean(github), as: github?.login ?? null, site: github ? (github.mode === "gh-cli" ? "GitHub CLI login" : "Token") : null, hint: hint(github?.token), ...this.live.github, state: github ? this.live.github.state : "off", manifestOutdated: false },
      { kind: "jira", connected: Boolean(jira), as: jira?.name ?? null, site: jira?.site ?? null, hint: hint(jira?.token), ...this.live.jira, state: jira ? this.live.jira.state : "off", manifestOutdated: false },
    ];
  }
}

// Seen-comment marks older than two days are dropped; the poll never looks back further than one.
function prune(seen: Record<string, string>, now: number): void {
  for (const [id, at] of Object.entries(seen)) if (!id.includes("etag") && Date.parse(at) < now - 2 * BACKFILL_MS) delete seen[id];
}
