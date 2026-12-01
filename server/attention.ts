import { type Bot, type BotAttention, type Conversation, DEFAULT_AVATAR_COLOR, DEFAULT_MASCOT } from "../shared/bots";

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

type Listener = (bots: BotAttention[]) => void;

// One shared list for every connected client. Refreshes run one at a time; a refresh asked for while one runs
// is folded into a single follow-up. Listeners hear only changes. A failed refresh keeps the last list.
export class AttentionFeed {
  private listeners = new Set<Listener>();
  private last: BotAttention[] | null = null;
  private lastKey = "";
  private running: Promise<void> | null = null;
  private queued: Promise<void> | null = null;

  constructor(
    private readonly read: () => Promise<BotAttention[]>,
    private readonly log: (message: string) => void = (message) => console.error(message),
  ) {}

  get size(): number {
    return this.listeners.size;
  }

  async subscribe(listener: Listener): Promise<() => void> {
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
    let bots: BotAttention[];
    try {
      bots = await this.read();
    } catch (error) {
      this.log(`botwise: could not refresh bots that need you: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    const key = JSON.stringify(bots);
    if (this.last !== null && key === this.lastKey) return;
    this.last = bots;
    this.lastKey = key;
    for (const listener of this.listeners) listener(bots);
  }
}
