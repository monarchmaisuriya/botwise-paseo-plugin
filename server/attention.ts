import { byPin } from "./chat-prefs";
import { type Bot, type BotAttention, type BotChat, type Conversation, DEFAULT_AVATAR_COLOR, DEFAULT_MASCOT, MAX_SIDEBAR_CHATS } from "../shared/bots";
import { chatStatus } from "../shared/chat-state";

type BotFields = Pick<Bot, "id" | "name" | "enabled"> & Partial<Pick<Bot, "avatar">>;
// Per bot: how many items need the owner and when the newest of them last changed.
export type ItemNeeds = ReadonlyMap<string, { count: number; latest: string }>;

export function attentionFromConversations(byBot: ReadonlyMap<string, readonly Conversation[]>, bots: readonly BotFields[], items: ItemNeeds = new Map()): BotAttention[] {
  const rows = bots
    .filter((bot) => bot.enabled)
    .map((bot) => {
      const open = (byBot.get(bot.id) ?? []).filter((conversation) => !conversation.archived);
      const waiting = open.filter((conversation) => conversation.needsYou);
      const asked = items.get(bot.id);
      const newestChat = waiting.reduce((latest, conversation) => (conversation.updatedAt > latest ? conversation.updatedAt : latest), "");
      return {
        botId: bot.id,
        name: bot.name,
        permission: waiting.filter((conversation) => conversation.needsYou === "permission").length,
        error: waiting.filter((conversation) => conversation.needsYou === "error").length,
        open: open.length,
        items: asked?.count ?? 0,
        avatar: bot.avatar ?? { mascot: DEFAULT_MASCOT, color: DEFAULT_AVATAR_COLOR },
        newest: asked && asked.count > 0 && asked.latest > newestChat ? asked.latest : newestChat,
      };
    });
  const waiting = rows.filter((row) => row.newest !== "").sort((a, b) => b.newest.localeCompare(a.newest));
  const rest = rows.filter((row) => row.newest === "").sort((a, b) => a.name.localeCompare(b.name));
  return [...waiting, ...rest].map(({ newest: _newest, ...bot }) => bot);
}

// The open bot chats (not archived) of turned-on bots, for the sidebar's Bot chats section. Paseo reports every agent
// that is not loaded in memory as "closed", so that status does not mean the chat is finished. Rows: every one that
// needs the owner, newest first, then the newest others up to `limit` in all; tab runs of one automation share a row.
// `total` counts every open chat, each run included.
export function recentChats(byBot: ReadonlyMap<string, readonly Conversation[]>, bots: readonly BotFields[], limit = MAX_SIDEBAR_CHATS, options: { sort: "attention" | "recent" } = { sort: "attention" }, automationNames: ReadonlyMap<string, string> = new Map()): { chats: BotChat[]; total: number } {
  const byId = new Map(bots.filter((bot) => bot.enabled).map((bot) => [bot.id, bot]));
  const chats: BotChat[] = [];
  for (const [botId, conversations] of byBot) {
    const bot = byId.get(botId);
    if (!bot) continue;
    const groups = new Map<string, Conversation[]>();
    for (const conversation of conversations) {
      if (conversation.archived) continue;
      // Tab runs of one automation share a row; a background run has no tab to open, so it keeps its own.
      if (conversation.automationId && !conversation.background) {
        const group = groups.get(conversation.automationId);
        if (group) { group.push(conversation); continue; }
        groups.set(conversation.automationId, [conversation]);
      }
      chats.push(toChat(botId, bot, conversation));
    }
    for (const [automationId, runs] of groups) {
      // The row stands where its first-listed run was pushed; the runs are ordered here, since callers' order is not.
      const index = chats.findIndex((chat) => chat.agentId === runs[0].agentId);
      const newest = [...runs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      chats[index] = automationRow(toChat(botId, bot, newest[0]), automationId, newest, automationNames.get(automationId));
    }
  }
  const open = [...byBot].filter(([botId]) => byId.has(botId)).reduce((sum, [, conversations]) => sum + conversations.filter((conversation) => !conversation.archived).length, 0);
  return { ...selectChats(chats, options, limit), total: open };
}

// The row for every tab run of one automation (runs sorted newest first). It shows the newest run that needs the
// owner, else the newest run; the row's workspace is the newest run's.
function automationRow(newest: BotChat, automationId: string, runs: readonly Conversation[], name: string | undefined): BotChat {
  const shown = runs.find((run) => ["needs_input", "failed", "attention"].includes(chatStatus(run))) ?? runs[0];
  const olderWorkspaces = new Map<string, { workspaceId: string; title: string | null; agentId: string }>();
  for (const run of runs) if (run.workspaceId && run.workspaceId !== runs[0].workspaceId && !olderWorkspaces.has(run.workspaceId)) olderWorkspaces.set(run.workspaceId, { workspaceId: run.workspaceId, title: null, agentId: run.agentId });
  return {
    ...newest,
    agentId: shown.agentId,
    title: name ?? shown.title,
    status: shown.status,
    needsYou: shown.needsYou,
    requiresAttention: shown.requiresAttention,
    attentionReason: shown.attentionReason,
    workspaceId: runs[0].workspaceId,
    pending: shown.requests.length,
    waitingOn: shown.waitingOn,
    updatedAt: runs[0].updatedAt,
    automationId,
    runs: runs.length,
    runIds: runs.map((run) => run.agentId),
    olderWorkspaces: [...olderWorkspaces.values()],
  };
}

function toChat(botId: string, bot: BotFields, conversation: Conversation): BotChat {
  return {
    agentId: conversation.agentId,
    botId,
    botName: bot.name,
    avatar: bot.avatar ?? { mascot: DEFAULT_MASCOT, color: DEFAULT_AVATAR_COLOR },
    title: conversation.title,
    status: conversation.status,
    needsYou: conversation.needsYou,
    requiresAttention: conversation.requiresAttention,
    attentionReason: conversation.attentionReason,
    updatedAt: conversation.updatedAt,
    source: conversation.source,
    workspaceId: conversation.workspaceId,
    provider: conversation.provider,
    model: conversation.model,
    pending: conversation.requests.length,
    waitingOn: conversation.waitingOn,
    pinned: false,
    pinnedAt: null,
    automationId: null,
    runs: 1,
    runIds: [],
    olderWorkspaces: [],
  };
}

export function selectChats(chats: readonly BotChat[], options: { sort: "attention" | "recent" }, limit = MAX_SIDEBAR_CHATS): { chats: BotChat[]; total: number } {
  const eligible = [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const pinned = eligible.filter((chat) => chat.pinned).sort(byPin);
  if (options.sort === "recent") {
    return { chats: [...pinned, ...eligible.filter((chat) => !chat.pinned).slice(0, Math.max(0, limit - pinned.length))], total: eligible.length };
  }
  const needsAttention = (chat: BotChat) => !chat.pinned && ["needs_input", "failed", "attention"].includes(chatStatus(chat));
  const waiting = eligible.filter(needsAttention);
  const rest = eligible.filter((chat) => !chat.pinned && !needsAttention(chat));
  return { chats: [...pinned, ...waiting, ...rest.slice(0, Math.max(0, limit - pinned.length - waiting.length))], total: eligible.length };
}

type Listener<T> = (value: T) => void;

// One shared list for every connected client. Refreshes run one at a time; a refresh asked for while one runs
// is folded into a single follow-up. Listeners hear only changes. A failed refresh keeps the last list.
export class AttentionFeed<T = BotAttention[]> {
  private listeners = new Set<Listener<T>>();
  private last: T | null = null;
  private lastKey = "";
  private running: Promise<void> | null = null;
  private queued: Promise<void> | null = null;

  constructor(
    private readonly read: () => Promise<T | undefined>,
    private readonly log: (message: string) => void = (message) => console.error(message),
  ) {}

  get size(): number {
    return this.listeners.size;
  }

  invalidate(): void {
    this.last = null;
  }

  async subscribe(listener: Listener<T>): Promise<() => void> {
    // With no other subscriber, nothing has refreshed the list since the last one left, so it may be stale.
    const fresh = this.listeners.size === 0 || this.last === null;
    this.listeners.add(listener);
    if (fresh) {
      this.last = null;
      await this.refresh();
    } else listener(this.last!);
    return () => {
      this.listeners.delete(listener);
    };
  }

  refresh(): Promise<void> {
    if (!this.running) {
      this.running = this.run().finally(() => {
        this.running = null;
      });
      return this.running;
    }
    this.queued ??= this.running.then(() => {
      this.queued = null;
      return this.refresh();
    });
    return this.queued;
  }

  private async run(): Promise<void> {
    let bots: T | undefined;
    try {
      bots = await this.read();
    } catch (error) {
      this.log(`botwise: could not refresh bots that need you: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (bots === undefined) return;
    const key = JSON.stringify(bots);
    if (this.last !== null && key === this.lastKey) return;
    this.last = bots;
    this.lastKey = key;
    for (const listener of this.listeners) listener(bots);
  }
}
