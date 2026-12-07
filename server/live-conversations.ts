import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { type Conversation, MAX_SCANNED_AGENTS } from "../shared/bots";
import { boundBotId } from "./hooks";
import { toConversation } from "./conversations";

type Paseo = PluginHandlerContext["paseo"];
type Page = Awaited<ReturnType<Paseo["agents"]["list"]>>;
type Agent = Page["entries"][number]["agent"];

// One authoritative agent observation per active sidebar lifetime. Reconnect snapshots replace the map;
// updates received while older pages load win over those pages, including removals.
export class LiveConversations {
  failed = false;
  private agents = new Map<string, Agent>();
  private stop: (() => void) | null = null;
  private lifetime = new AbortController();
  private generation = 0;
  private overlay: Map<string, Agent | null> | null = null;
  private ready: Promise<void>;
  private cancelRead: () => void = () => {};

  constructor(paseo: Paseo, changed: () => void, private readonly log = (message: string) => console.error(message)) {
    let resolve: () => void = () => {};
    let reject: (error: unknown) => void = () => {};
    this.ready = new Promise<void>((accept, fail) => { resolve = accept; reject = fail; });
    this.cancelRead = () => reject(new Error("Live agent observation stopped"));
    void this.ready.catch(() => {});
    const report = (error: unknown) => {
      if (this.lifetime.signal.aborted) return;
      this.failed = true;
      this.log(`botwise: live agent observation failed: ${error instanceof Error ? error.message : String(error)}`);
      reject(error);
    };
    void paseo.agents.list({ subscribe: {}, filter: { includeArchived: true, includeBackground: true }, page: { limit: 200 }, sort: [{ key: "updated_at", direction: "desc" }], signal: this.lifetime.signal }).then(({ subscription }) => {
      if (this.lifetime.signal.aborted) return subscription.release();
      const unobserve = subscription.subscribe({
        snapshot: (snapshot) => {
          const generation = ++this.generation;
          const overlay = new Map<string, Agent | null>();
          this.overlay = overlay;
          void (async () => {
            const agents = new Map<string, Agent>();
            let page: Page = snapshot;
            let scanned = 0;
            for (;;) {
              for (const { agent } of page.entries) if (boundBotId(agent.metadata)) agents.set(agent.id, agent);
              scanned += page.entries.length;
              if (!page.pageInfo.hasMore || !page.pageInfo.nextCursor || scanned >= MAX_SCANNED_AGENTS) break;
              page = await paseo.agents.list({ filter: { includeArchived: true, includeBackground: true }, page: { limit: 200, cursor: page.pageInfo.nextCursor }, sort: [{ key: "updated_at", direction: "desc" }], signal: this.lifetime.signal });
              if (this.lifetime.signal.aborted || generation !== this.generation) return;
            }
            if (this.lifetime.signal.aborted || generation !== this.generation || this.failed) return;
            for (const [id, agent] of overlay) {
              if (agent && boundBotId(agent.metadata)) agents.set(id, agent);
              else agents.delete(id);
            }
            this.agents = agents;
            this.overlay = null;
            resolve();
            changed();
          })().catch((error) => { if (generation === this.generation) report(error); });
        },
        update: (message) => {
          if (this.lifetime.signal.aborted || this.failed || message.type !== "agent_update") return;
          const update = message.payload;
          const id = update.kind === "remove" ? update.agentId : update.agent.id;
          const agent = update.kind === "upsert" && boundBotId(update.agent.metadata) ? update.agent : null;
          if (update.kind === "upsert" && !agent && !this.agents.has(id) && !this.overlay) return;
          // Do not retain unrelated agent traffic while bootstrapping.
          if (!this.agents.has(id) && !this.overlay && (!agent || !boundBotId(agent.metadata))) return;
          if (this.overlay) {
            if (!this.overlay.has(id) && this.overlay.size >= MAX_SCANNED_AGENTS) {
              report(new Error("Live agent bootstrap changed beyond its 1000-agent reconciliation limit"));
              return;
            }
            // Unbinding/removal tombstones are necessary for agents not reached by pagination yet.
            this.overlay.set(id, agent);
            return;
          }
          if (agent && boundBotId(agent.metadata)) this.agents.set(id, agent);
          else this.agents.delete(id);
          changed();
        },
        error: report,
      });
      this.stop = () => { unobserve(); void subscription.release().catch(report); };
    }).catch(report);
  }

  async read(): Promise<Map<string, Conversation[]>> {
    await this.ready;
    const byBot = new Map<string, Conversation[]>();
    for (const agent of this.agents.values()) {
      const botId = boundBotId(agent.metadata);
      if (botId) byBot.set(botId, [...(byBot.get(botId) ?? []), toConversation(agent)]);
    }
    return byBot;
  }

  dispose(): void {
    if (this.lifetime.signal.aborted) return;
    this.lifetime.abort();
    this.cancelRead();
    this.stop?.();
    this.agents.clear();
    this.overlay = null;
  }
}
