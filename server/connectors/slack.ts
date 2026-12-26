import type { InboundEvent } from "./router";

// Slack through Socket Mode: Botwise opens an outbound WebSocket to Slack, so no public URL is needed
// (https://docs.slack.dev/apis/events-api/using-socket-mode). The owner creates the app from this manifest.
// im:write lets Botwise open a direct message, for private answers and approval buttons.
export const SLACK_SCOPES = ["app_mentions:read", "chat:write", "im:history", "im:write", "channels:history", "groups:history", "users:read", "reactions:read", "files:read"];
// Raised whenever the manifest changes, so Botwise can ask the owner to update an app made from an older one.
export const SLACK_MANIFEST_VERSION = 3;
// Event names as the manifest takes them (https://docs.slack.dev/reference/app-manifest).
export const SLACK_EVENTS = ["app_mention", "message.im", "message.channels", "message.groups", "reaction_added", "app_home_opened"];

export function slackManifest(name = "Botwise"): string {
  return [
    "display_information:",
    `  name: ${name}`,
    "  description: Your Paseo bots, from Botwise",
    "features:",
    "  app_home:",
    "    home_tab_enabled: true",
    "    messages_tab_enabled: true",
    "    messages_tab_read_only_enabled: false",
    "  bot_user:",
    `    display_name: ${name}`,
    "    always_online: false",
    "oauth_config:",
    "  scopes:",
    "    bot:",
    ...SLACK_SCOPES.map((scope) => `      - ${scope}`),
    "settings:",
    "  event_subscriptions:",
    "    bot_events:",
    ...SLACK_EVENTS.map((event) => `      - ${event}`),
    // Button clicks arrive over the same socket (https://docs.slack.dev/apis/events-api/using-socket-mode#button).
    "  interactivity:",
    "    is_enabled: true",
    "  org_deploy_enabled: false",
    "  socket_mode_enabled: true",
    "  token_rotation_enabled: false",
    "",
  ].join("\n");
}

type Fetch = typeof fetch;

export async function call<T>(fetcher: Fetch, token: string, method: string, body: Record<string, unknown> = {}): Promise<T & { ok: boolean; error?: string }> {
  const response = await fetcher(`https://slack.com/api/${method}`, { method: "POST", signal: AbortSignal.timeout(15_000), redirect: "error", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(body) });
  if (response.status === 429) throw new Error(`Slack is rate limiting ${method}; try again in ${response.headers.get("retry-after") ?? "a minute"}s.`);
  const json = (await response.json()) as T & { ok: boolean; error?: string };
  if (!json.ok) throw new Error(`Slack ${method} failed: ${json.error ?? "unknown_error"}`);
  return json;
}

export async function slackIdentity(fetcher: Fetch, botToken: string, appToken: string) {
  const auth = await call<{ team_id: string; user_id: string; user: string; team: string }>(fetcher, botToken, "auth.test");
  // The app-level token is checked by opening (and dropping) a socket URL.
  await call<{ url: string }>(fetcher, appToken, "apps.connections.open");
  return { teamId: auth.team_id, botUserId: auth.user_id, botName: auth.user, team: auth.team };
}

// Turns a model's reply into text Slack will not use to ping a whole channel or group.
export function neutralizeSlack(text: string): string {
  return text.replace(/<!(channel|here|everyone)(\|[^>]*)?>/g, "$1").replace(/<!subteam\^[^>]+>/g, "group").replace(/(^|\s)@(channel|here|everyone)\b/g, "$1$2");
}

// threadTs null posts straight into the conversation (a direct message). Returns the message's channel and ts.
export async function slackReply(fetcher: Fetch, botToken: string, channel: string, threadTs: string | null, text: string, blocks?: unknown[]): Promise<{ channel: string; ts: string }> {
  const posted = await call<{ channel: string; ts: string }>(fetcher, botToken, "chat.postMessage", { channel, ...(threadTs ? { thread_ts: threadTs } : {}), text: neutralizeSlack(text).slice(0, 3_900), unfurl_links: false, ...(blocks ? { blocks } : {}) });
  return { channel: posted.channel, ts: posted.ts };
}

// A direct message to one person. Fails, never falls back to a channel, when the app lacks im:write.
export async function slackDm(fetcher: Fetch, botToken: string, user: string, text: string, blocks?: unknown[]): Promise<{ channel: string; ts: string }> {
  let channel: string;
  try {
    channel = (await call<{ channel: { id: string } }>(fetcher, botToken, "conversations.open", { users: user })).channel.id;
  } catch (error) {
    if (/missing_scope/.test(String(error))) throw new Error("Private reply failed: update the Slack app from Botwise's manifest (missing im:write). Nothing was posted publicly.");
    throw error;
  }
  return slackReply(fetcher, botToken, channel, null, text, blocks);
}

// Replaces a message Botwise posted, for example to show an outcome and drop its buttons.
export async function slackUpdate(fetcher: Fetch, botToken: string, channel: string, ts: string, text: string, blocks: unknown[] = []): Promise<void> {
  await call(fetcher, botToken, "chat.update", { channel, ts, text: neutralizeSlack(text).slice(0, 3_900), blocks });
}

// A message with one section of text and buttons whose values Botwise reads back when one is clicked.
// Slack refuses section text over 3,000 characters. A message asking for a decision is never cut short: it throws.
export const BUTTON_TEXT_MAX = 2_990;
export function buttonBlocks(text: string, buttons: Array<{ label: string; value: string; style?: "primary" | "danger" }>): unknown[] {
  const shown = neutralizeSlack(text);
  if (shown.length > BUTTON_TEXT_MAX) throw new Error(`Too long to show in full in Slack (${shown.length} of ${BUTTON_TEXT_MAX} characters).`);
  return [
    { type: "section", text: { type: "mrkdwn", text: shown } },
    { type: "actions", elements: buttons.map((button) => ({ type: "button", text: { type: "plain_text", text: button.label }, value: button.value, action_id: button.value.slice(0, 255), ...(button.style ? { style: button.style } : {}) })) },
  ];
}

// The word "private" or "dm" anywhere in a message asks for the answer by direct message.
export function asksPrivately(text: string): boolean {
  return /\b(private|dm)\b/i.test(text);
}

// A button click, as Slack sends it over the socket: who clicked (Slack's own field), in which team, which button,
// and the message it was on.
export type SlackAction = { userId: string; teamId: string; value: string; channel: string | null; ts: string | null };

export function slackToAction(payload: Record<string, unknown>): SlackAction | null {
  if (payload.type !== "block_actions") return null;
  const user = payload.user as { id?: unknown; team_id?: unknown } | undefined;
  const team = payload.team as { id?: unknown } | undefined;
  const action = (payload.actions as Array<{ value?: unknown }> | undefined)?.[0];
  const container = payload.container as { channel_id?: unknown; message_ts?: unknown } | undefined;
  if (typeof user?.id !== "string" || typeof action?.value !== "string") return null;
  const teamId = typeof team?.id === "string" ? team.id : typeof user.team_id === "string" ? user.team_id : "";
  return { userId: user.id, teamId, value: action.value, channel: typeof container?.channel_id === "string" ? container.channel_id : null, ts: typeof container?.message_ts === "string" ? container.message_ts : null };
}

type SlackMessageEvent = { type: string; subtype?: string; bot_id?: string; user?: string; text?: string; channel?: string; channel_type?: string; ts?: string; thread_ts?: string };

// One Events API payload from the socket, as an inbound event, or null when Botwise ignores it: edits and other
// subtypes, any bot's message (its own replies included), and channel messages that are not in a thread Botwise
// already follows (those need a mention).
export function slackToEvent(
  payload: { team_id?: string; event?: SlackMessageEvent },
  ctx: { botUserId: string; ownerId: string; userName(id: string): string; knownThread(key: string): boolean },
): InboundEvent | null {
  const event = payload.event;
  if (!event || (event.type !== "message" && event.type !== "app_mention") || !event.user || !event.channel || !event.ts) return null;
  if (event.subtype || event.bot_id || event.user === ctx.botUserId) return null;
  const isDm = event.channel_type === "im";
  const threadTs = event.thread_ts ?? event.ts;
  const thread = `slack:${payload.team_id ?? "T"}:${event.channel}:${isDm ? "dm" : threadTs}`;
  const mention = event.type === "app_mention" || (event.text ?? "").includes(`<@${ctx.botUserId}>`);
  if (event.type === "message" && !isDm && (mention || !ctx.knownThread(thread))) return null;
  const text = (event.text ?? "").replace(new RegExp(`<@${ctx.botUserId}>`, "g"), "").trim();
  const handle = /^\/?([a-z0-9][a-z0-9-]{0,39})\b/i.exec(text)?.[1] ?? null;
  return {
    kind: "slack",
    thread,
    where: isDm ? `a direct message` : `<#${event.channel}>`,
    url: null,
    senderId: event.user,
    senderName: ctx.userName(event.user),
    fromOwner: event.user === ctx.ownerId,
    text,
    privateAsked: asksPrivately(text),
    handle,
    // Direct messages reach a bot whatever channels it lists.
    scope: isDm ? "dm" : event.channel,
  };
}

type Socket = { send(data: string): void; close(): void; addEventListener(type: string, listener: (event: { data?: unknown }) => void): void };

// Keeps one Socket Mode connection open: acknowledges every envelope at once, hands events_api payloads and button
// clicks (interactive) on, and
// reconnects on Slack's refresh or a drop, waiting 1 s doubling to 60 s between failed attempts.
export class SlackSocket {
  private socket: Socket | null = null;
  private stopped = false;
  private backoff = 1_000;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly deps: {
      appToken: string;
      fetcher: Fetch;
      open(url: string): Socket;
      onEvent(envelopeId: string, payload: Record<string, unknown>): void;
      onAction?(envelopeId: string, payload: Record<string, unknown>): void;
      onState(state: "connecting" | "live" | "error", error?: string): void;
    },
  ) {}

  start(): void {
    this.stopped = false;
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.socket?.close();
    this.socket = null;
  }

  // A drop or a failed attempt is retried and reported as "connecting"; "error" means the socket gave up.
  private retry(error?: string): void {
    if (this.stopped) return;
    this.deps.onState("connecting", error);
    this.timer = setTimeout(() => void this.connect(), this.backoff);
    this.backoff = Math.min(this.backoff * 2, 60_000);
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.deps.onState("connecting");
    let url: string;
    try {
      url = (await call<{ url: string }>(this.deps.fetcher, this.deps.appToken, "apps.connections.open")).url;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // A revoked or wrong token will not fix itself.
      if (/invalid_auth|not_authed|token_revoked|account_inactive/.test(message)) {
        this.deps.onState("error", message);
        return;
      }
      return this.retry(message);
    }
    if (this.stopped) return;
    const socket = this.deps.open(url);
    this.socket = socket;
    socket.addEventListener("message", (message) => {
      if (this.stopped || this.socket !== socket) return;
      let envelope: { type?: string; envelope_id?: string; payload?: Record<string, unknown>; reason?: string };
      try {
        envelope = JSON.parse(String(message.data));
      } catch {
        return;
      }
      if (envelope.type === "hello") {
        this.backoff = 1_000;
        this.deps.onState("live");
        return;
      }
      if (envelope.type === "disconnect") {
        socket.close();
        return;
      }
      if (envelope.envelope_id) socket.send(JSON.stringify({ envelope_id: envelope.envelope_id }));
      if (envelope.type === "events_api" && envelope.envelope_id && envelope.payload) this.deps.onEvent(envelope.envelope_id, envelope.payload);
      if (envelope.type === "interactive" && envelope.envelope_id && envelope.payload) this.deps.onAction?.(envelope.envelope_id, envelope.payload);
    });
    socket.addEventListener("close", () => {
      if (this.socket === socket) this.socket = null;
      this.retry();
    });
    socket.addEventListener("error", () => undefined);
  }
}
