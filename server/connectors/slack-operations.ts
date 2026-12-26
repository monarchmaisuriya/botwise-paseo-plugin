import { randomUUID } from "node:crypto";
import { checkQuestions, observeChannel, type MonitorContext } from "./slack-monitor";
import { controlAgent } from "./slack-control";
import { githubRequest } from "./github";
import { pullRequest } from "./slack-pr";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { Bot } from "../../shared/bots";
import { isOpen } from "../../shared/items";
import { allAgents } from "../bot-cleanup";
import { boundBotId } from "../hooks";
import { AutomationStore } from "../automations";
import { reportText } from "./slack-reports";
import { ItemStore } from "../items";
import type { BotStore } from "../store";
import { buttonBlocks, call, slackDm, slackReply, slackUpdate, type SlackAction } from "./slack";
import type { Credentials, Subscription, Vault } from "./vault";

type Request = { botId: string; handle: string; eventId: string; files: unknown[]; command: string; githubGeneration?: string };
type Slack = NonNullable<Credentials["slack"]>;
type Host = PluginHandlerContext["paseo"];
type Connection = {
  config: Slack;
  generation: string;
  bots: BotStore;
  vault: Vault;
  host(): Host | null;
  current(): boolean;
  fetcher: typeof fetch;
  githubToken(config: NonNullable<Credentials["github"]>): Promise<string>;
};

const escapeText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const active = (bot: Bot) => bot.enabled && bot.connectors.slack?.on && bot.connectors.slack.ownerCommands === true;
const section = (text: string) => ({ type: "section", text: { type: "plain_text", text: text.slice(0, 2900) } });

export class SlackOperations {
  private readonly pending = new Map<string, { input: Request; preview: string; channel: string; ts: string; until: number }>();
  private readonly items: ItemStore;
  private readonly fetcher: typeof fetch;
  constructor(private readonly connection: Connection) {
    this.items = new ItemStore(connection.bots);
    this.fetcher = async (url, init) => {
      await this.assertCurrent();
      return connection.fetcher(url, init);
    };
  }

  private async assertCurrent() {
    const credentials = await this.connection.vault.credentials();
    if (!this.connection.current() || !credentials.slack || credentials.generations?.slack !== this.connection.generation || credentials.slack.botToken !== this.connection.config.botToken) throw new Error("Slack connection changed. Send a new request.");
  }

  private host() {
    const host = this.connection.host();
    if (!host) throw new Error("Paseo is disconnected.");
    return host;
  }

  private async home() {
    const { config, bots } = this.connection;
    const enabled = (await bots.list()).filter(active);
    const blocks: unknown[] = [
      { type: "header", text: { type: "plain_text", text: "Botwise" } },
      { type: "actions", elements: [{ type: "button", action_id: "refresh", text: { type: "plain_text", text: "Refresh" }, value: "home:refresh" }] },
    ];
    if (!enabled.length) blocks.push(section("Enable Allow owner commands in a bot’s Slack settings to see its work here."));
    const agents = enabled.length ? await allAgents(this.host()) : [];
    for (const bot of enabled.slice(0, 20)) {
      const mine = agents.filter((agent) => !agent.archivedAt && boundBotId(agent.metadata) === bot.id);
      const tasks = (await this.items.list(bot.id)).filter((item) => isOpen(item.status));
      const approvals = mine.reduce((count, agent) => count + agent.pendingPermissions.length, 0);
      const handle = bot.connectors.slack!.handle;
      blocks.push({ type: "divider" }, section(`${bot.name} · ${approvals} approval${approvals === 1 ? "" : "s"} waiting\nDM !${handle} help for commands.`));
      const rows = mine.sort((a, b) => b.pendingPermissions.length - a.pendingPermissions.length || Number(b.status === "running") - Number(a.status === "running"));
      blocks.push(section([`Agents (${mine.length})`, ...rows.slice(0, 8).map((agent) => `${agent.pendingPermissions.length ? "Needs approval" : agent.status} · ${agent.title?.slice(0, 80) ?? "Chat"} · ${agent.id}`)].join("\n")));
      blocks.push(section([`Open tasks (${tasks.length})`, ...tasks.slice(0, 8).map((task) => `#${task.number} · ${task.title}`)].join("\n")));
    }
    if (enabled.length > 20) blocks.push(section("Showing the first 20 bots. Open Paseo for the full list."));
    await call(this.fetcher, config.botToken, "views.publish", { user_id: config.ownerId, view: { type: "home", blocks } });
  }

  private async claim(id: string) {
    const { vault, generation } = this.connection;
    return vault.updateState((state) => {
      const key = `operations:${generation}:${id}`;
      if (state.slackSeen[key]) return false;
      state.slackSeen[key] = new Date().toISOString();
      return true;
    });
  }

  private dm(text: string, blocks?: unknown[]) {
    const { config } = this.connection;
    return slackDm(this.fetcher, config.botToken, config.ownerId, escapeText(text), blocks);
  }

  private monitor(bot: Bot, settings: Subscription): MonitorContext {
    const { config, vault, bots } = this.connection;
    return {
      bot, settings, vault, items: this.items, ownerId: config.ownerId, botToken: config.botToken, fetcher: this.fetcher,
      dm: (text) => this.dm(text),
      assertCurrent: async () => {
        await this.assertCurrent();
        const current = await bots.get(bot.id);
        if (!active(current) || JSON.stringify(current.connectors.slack) !== JSON.stringify(bot.connectors.slack)) throw new Error("Slack channel access changed.");
      },
    };
  }

  private async subscriptions() {
    const { vault, bots, generation } = this.connection;
    const settings = (await vault.state()).subscriptions.filter((row) => row.generation === generation);
    if (!settings.length) return [];
    const enabled = (await bots.list()).filter(active);
    return settings.flatMap((row) => {
      const bot = enabled.find((candidate) => candidate.id === row.botId);
      return bot ? [{ bot, settings: row }] : [];
    });
  }

  private async follow(bot: Bot, command: string, event: Record<string, unknown>) {
    const { generation, vault } = this.connection;
    const agents = (await allAgents(this.host())).filter((agent) => !agent.archivedAt && boundBotId(agent.metadata) === bot.id);
    if (command === "agents") {
      await this.dm(agents.length ? agents.slice(0, 25).map((agent) => `${agent.id} · ${agent.status} · ${agent.title?.slice(0, 60) ?? "Chat"}`).join("\n") : "No agents for this bot.");
      return;
    }
    const [verb, id] = command.split(" ");
    const ts = event.thread_ts ?? event.ts;
    const channel = event.channel;
    if (typeof channel !== "string" || !/^D[A-Z0-9]+$/.test(channel) || typeof ts !== "string" || !/^\d+\.\d+$/.test(ts)) throw new Error("Missing DM thread.");
    if (verb === "follow" && !agents.some((agent) => agent.id === id)) {
      await this.dm("Choose an active agent belonging to this bot.");
      return;
    }
    const result = await vault.updateSubscription(generation, bot.id, (settings) => {
      settings.follows = settings.follows.filter((row) => row.id !== id);
      if (verb === "unfollow") return `Stopped following ${id}.`;
      if (settings.follows.length >= 20) return "Unfollow an agent first. This bot already follows 20.";
      settings.follows.push({ id, channel, ts });
      return `Following ${id}. Progress will appear under your command.`;
    });
    await this.dm(result);
  }

  async progress(botId: string, id: string, signalId: string, status: string) {
    const entry = (await this.subscriptions()).find(({ bot }) => bot.id === botId);
    if (!entry) return;
    const { bot, settings } = entry;
    const follow = settings.follows.find((row) => row.id === id);
    const notify = settings.notify && (status === "completed" || status === "failed");
    if ((!follow && !notify) || !await this.claim(`progress:${id}:${signalId}:${status}`)) return;
    const text = `${bot.name} · ${id} · ${status}`;
    await Promise.all([
      notify && this.dm(text),
      follow && slackReply(this.fetcher, this.connection.config.botToken, follow.channel, follow.ts, escapeText(text)),
    ]);
  }

  private async sample(bot: Bot, settings: Subscription) {
    const { generation, vault, config } = this.connection;
    const agents = await allAgents(this.host());
    for (const follow of settings.follows) {
      const agent = agents.find((row) => row.id === follow.id && !row.archivedAt && boundBotId(row.metadata) === bot.id);
      if (!agent?.activeTurn) continue;
      const page = await this.host().agents.ref(agent.id).timeline.refetch({ direction: "tail", limit: 25 });
      if (page.error) throw new Error("Could not read agent progress.");
      const recent = page.entries.filter((entry) => entry.turnId === agent.activeTurn?.turnId && entry.item.type === "tool_call").at(-1)?.item;
      if (recent?.type !== "tool_call") continue;
      const last = recent.callId + ":" + recent.status;
      if (last === follow.last) continue;
      const changed = await vault.updateSubscription(generation, bot.id, (current) => {
        const row = current.follows.find((row) => row.id === follow.id && row.ts === follow.ts && row.channel === follow.channel);
        if (!row || row.last === last) return false;
        row.last = last;
        return true;
      });
      if (changed) await slackReply(this.fetcher, config.botToken, follow.channel, follow.ts, escapeText(`${bot.name} · ${recent.name.slice(0, 80)} · ${recent.status}`));
    }
  }

  private async report(bot: Bot, kind: Subscription["reports"][number]["kind"], now: number) {
    const text = await reportText(bot, this.items, this.host(), kind, now, new AutomationStore(this.connection.bots));
    await this.dm(text);
  }

  async tick(now: number) {
    const { vault, generation } = this.connection;
    const date = new Date(now);
    const today = date.toISOString().slice(0, 10);
    const tasks: Array<() => Promise<void>> = [];
    for (const { bot, settings } of await this.subscriptions()) {
      if (settings.questions.some((question) => question.due <= now)) tasks.push(() => checkQuestions(this.monitor(bot, settings), now));
      if (settings.follows.length) tasks.push(() => this.sample(bot, settings));
      for (const report of settings.reports) {
        const slot = new Date(today + "T" + report.time + ":00Z");
        if (slot.getTime() > now) slot.setUTCDate(slot.getUTCDate() - 1);
        if (now - slot.getTime() >= 300_000 || (report.kind === "weekly" && slot.getUTCDay() !== 1)) continue;
        const day = slot.toISOString().slice(0, 10);
        if (report.last === day) continue;
        const due = await vault.updateSubscription(generation, bot.id, (current) => {
          const schedule = current.reports.find((row) => row.kind === report.kind && row.time === report.time);
          if (!schedule || schedule.last === day) return false;
          schedule.last = day;
          return true;
        });
        if (due) tasks.push(() => this.report(bot, report.kind, now));
      }
    }
    const results = await Promise.allSettled(tasks.map((run) => run()));
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  }

  private async command(bot: Bot, command: string, eventId: string, event: Record<string, unknown>) {
    const { vault, generation } = this.connection;
    const handle = "!" + bot.connectors.slack!.handle;
    if (/^(agents|(?:unfollow|follow) [\w-]+)$/.test(command)) return this.follow(bot, command, event);
    if (/^(start|redirect|resume|stop|pr) /.test(command)) {
      const files = Array.isArray(event.files) ? event.files : [];
      if (command.startsWith("pr ") && !(await vault.credentials()).github) {
        await this.dm("Connect GitHub first.");
        return;
      }
      await this.propose({ botId: bot.id, handle: bot.connectors.slack!.handle, command, eventId, files, githubGeneration: (await vault.credentials()).generations?.github });
      return;
    }
    const monitor = /^monitor ([CG][A-Z0-9]{1,39}) (on|off)$/.exec(command);
    if (monitor) {
      const [, channel, option] = monitor;
      const channels = bot.connectors.slack!.channels;
      if (option === "on" && channels.length && !channels.some((id) => id.toUpperCase() === channel)) {
        await this.dm("That channel is outside this bot’s Slack settings.");
        return;
      }
      const response = await vault.updateSubscription(generation, bot.id, async (settings, subscriptions) => {
        const existing = new Set((await this.connection.bots.list()).map((row) => row.id));
        for (let i = subscriptions.length - 1; i >= 0; i--) {
          if (!existing.has(subscriptions[i].botId)) subscriptions.splice(i, 1);
        }
        if (option === "on" && subscriptions.some((row) => row.botId !== bot.id && row.channels.includes(channel))) return "Another bot monitors that channel.";
        settings.channels = settings.channels.filter((id) => id !== channel);
        if (option === "on") settings.channels.push(channel);
        else settings.questions = settings.questions.filter((row) => row.channel !== channel);
        return `${bot.name} · Monitoring ${channel} ${option}.`;
      });
      await this.dm(response);
      return;
    }
    const report = /^report (standup|pending|weekly) (now|off|(?:[01]\d|2[0-3]):[0-5]\d)$/.exec(command);
    if (report) {
      const [, kind, time] = report;
      if (kind !== "standup" && kind !== "weekly" && kind !== "pending") return;
      if (time === "now") return this.report(bot, kind, Date.now());
      await vault.updateSubscription(generation, bot.id, (settings) => {
        if (settings.reports.some((row) => row.kind === kind && row.time === time)) return;
        settings.reports = settings.reports.filter((row) => row.kind !== kind);
        if (time !== "off") settings.reports.push({ kind, time });
      });
      await this.dm(`${bot.name} · ${kind} report ${time === "off" ? "off" : (kind === "weekly" ? "Mondays" : "daily") + " at " + time + " UTC"}.`);
      return;
    }
    const notify = /^notify (on|off)$/.exec(command);
    if (notify) {
      await vault.updateSubscription(generation, bot.id, (settings) => { settings.notify = notify[1] === "on"; });
      await this.dm(`${bot.name} · Completion notifications ${notify[1]}.`);
      return;
    }
    if (command === "help") {
      await this.dm([`Message me with ${handle} followed by one command:`,
        "agents · follow ID · unfollow ID · notify on|off",
        "start claude|codex|opencode TASK · stop ID · resume ID · redirect ID TASK",
        "report standup|weekly|pending now|HH:MM|off (UTC, weekly on Monday)",
        "monitor CHANNEL_ID on|off · react with :pushpin: in a monitored channel to make a task",
        "pr show OWNER/REPO#N · pr ci OWNER/REPO#N · pr review OWNER/REPO#N USER",
      ].join("\n"));
      return;
    }
    await this.dm(`Unknown command. Send ${handle} help.`);
  }

  private async run(input: Request, preview?: string) {
    const { vault, bots, config } = this.connection;
    const { botId, command, eventId, files } = input;
    const bot = await bots.get(botId);
    const assertCurrent = async () => {
      await this.assertCurrent();
      const current = await bots.get(botId);
      if (!active(current) || current.cwd !== bot.cwd || current.provider !== bot.provider || current.model !== bot.model || current.connectors.slack?.handle !== input.handle) throw new Error("Bot settings changed.");
      if (command.startsWith("pr ")) {
        const credentials = await vault.credentials();
        if (!credentials.github || credentials.generations?.github !== input.githubGeneration || JSON.stringify(current.connectors.github) !== JSON.stringify(bot.connectors.github)) throw new Error("GitHub settings changed.");
      }
    };
    await assertCurrent();
    const common = { bot, command, confirmed: preview !== undefined, expectedPreview: preview };
    if (command.startsWith("pr ")) {
      const { github } = await vault.credentials();
      if (!github) return { text: "Connect GitHub first." };
      const token = await this.connection.githubToken(github);
      const account = await githubRequest<{ login: string }>((url, init) => this.fetcher(url, { ...init, redirect: "error", signal: AbortSignal.timeout(15_000) }), token, "/user");
      if (account.data?.login?.toLowerCase() !== github.login.toLowerCase()) return { text: "GitHub account changed. Reconnect GitHub in Paseo." };
      return pullRequest({ ...common, token, fetcher: async (url, init) => {
        await assertCurrent();
        return this.fetcher(url, init);
      } });
    }
    return controlAgent({ ...common, assertCurrent, eventId, files, paseo: this.host(), botToken: config.botToken, fetcher: this.fetcher });
  }

  private async propose(input: Request) {
    const result = await this.run(input);
    if (!result.confirm) {
      await this.dm(result.text);
      return;
    }
    for (const [key, value] of this.pending) if (value.until <= Date.now()) this.pending.delete(key);
    if (this.pending.size >= 20) {
      await this.dm("20 actions are waiting. Resolve them or wait five minutes.");
      return;
    }
    const key = randomUUID();
    const label = input.command.startsWith("pr ") ? "Request review" : input.command.split(" ")[0] + " agent";
    const blocks = buttonBlocks("Confirm", [
      { label: label[0].toUpperCase() + label.slice(1), value: "operation:yes:" + key, style: input.command.startsWith("stop ") ? "danger" : "primary" },
      { label: "Cancel", value: "operation:no:" + key },
    ]);
    blocks[0] = section(result.text);
    const { channel, ts } = await this.dm(result.text, blocks);
    this.pending.set(key, { input, preview: result.text, channel, ts, until: Date.now() + 300_000 });
  }

  async action(action: SlackAction) {
    const { config } = this.connection;
    if (action.userId !== config.ownerId || action.teamId !== config.teamId) return;
    if (action.value === "home:refresh") return this.home();
    const match = /^operation:(yes|no):([a-f0-9-]+)$/.exec(action.value);
    if (!match) return;
    const pending = this.pending.get(match[2]);
    if (!pending || pending.ts !== action.ts || pending.channel !== action.channel) {
      await this.dm("Action unavailable. Check its outcome before sending another command.");
      return;
    }
    this.pending.delete(match[2]);
    let outcome = "Canceled.";
    if (pending.until <= Date.now()) outcome = "Confirmation expired. Send a new command.";
    else if (match[1] === "yes") {
      try {
        outcome = (await this.run(pending.input, pending.preview)).text;
      } catch {
        outcome = "Could not confirm the outcome. Check Paseo or GitHub before retrying.";
      }
    }
    await slackUpdate(this.fetcher, config.botToken, pending.channel, pending.ts, escapeText(outcome), [section(outcome)]);
  }

  async receive(payload: Record<string, unknown>): Promise<boolean> {
    const { config } = this.connection;
    if (payload.team_id !== config.teamId) return true;
    const event = payload.event as Record<string, unknown> | undefined;
    if (!event || event.bot_id || event.user === config.botUserId) return true;
    if (event.type === "app_home_opened") {
      if (event.user === config.ownerId && event.tab === "home") await this.home();
      return true;
    }
    const text = typeof event.text === "string" ? event.text.trim() : "";
    if (event.type === "message" && event.channel_type === "im" && text.startsWith("!")) {
      if (event.user !== config.ownerId || (event.subtype && event.subtype !== "file_share")) return true;
      const id = payload.event_id;
      if (typeof id !== "string" || !id || !(await this.claim(id))) return true;
      await this.assertCurrent();
      const request = /^!([a-z0-9-]{1,40})\s+([\s\S]+)$/i.exec(text);
      const matches = (await this.connection.bots.list()).filter((bot) => active(bot) && bot.connectors.slack!.handle.toLowerCase() === request?.[1].toLowerCase());
      if (!request || matches.length !== 1) await this.dm("Use !handle help with a unique bot handle. Turn on Allow owner commands in its Slack settings.");
      else {
        try {
          await this.command(matches[0], request[2], id, event);
        } catch (error) {
          const message = error instanceof Error && /^(Use pr |Could not read GitHub|This GitHub repository)/.test(error.message) ? error.message : "Command failed. Check the connector and agent settings before retrying.";
          await this.dm(message);
        }
      }
      return true;
    }
    if ((event.type === "message" && event.channel_type !== "im") || event.type === "reaction_added") {
      if (typeof payload.event_id === "string") {
        for (const { bot, settings } of await this.subscriptions()) {
          if (settings.channels.length) await observeChannel(this.monitor(bot, settings), event, payload.event_id, Date.now());
        }
      }
      if (event.type === "reaction_added") return true;
    }
    return false;
  }
}
