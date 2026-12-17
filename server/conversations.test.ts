import { describe, expect, it } from "vitest";
import { collectConversations, toConversation } from "./conversations";
import { providerOptions } from "./providers";

function agent(id: string, fields: Record<string, unknown> = {}) {
  return {
    id,
    workspaceId: "ws-1",
    title: `Chat ${id}`,
    status: "idle",
    pendingPermissions: [],
    archivedAt: null,
    updatedAt: `2026-11-29T10:0${id.length}:00Z`,
    metadata: {},
    ...fields,
  };
}

describe("toConversation", () => {
  it("retains native unread state and stops treating an acknowledged error as waiting", () => {
    expect(toConversation(agent("done", { requiresAttention: true, attentionReason: "finished" }) as never)).toMatchObject({ requiresAttention: true, attentionReason: "finished", needsYou: null });
    expect(toConversation(agent("seen-error", { status: "error", requiresAttention: false, attentionReason: null }) as never).needsYou).toBeNull();
  });
  it("carries what an idle chat still waits on, from the daemon's count or its running background work, without asking the owner", () => {
    expect(toConversation(agent("a", { waitingOn: 2 }) as never)).toMatchObject({ waitingOn: 2, needsYou: null });
    expect(toConversation(agent("a", { backgroundWork: { count: 3, runningCount: 1 } }) as never).waitingOn).toBe(1);
    expect(toConversation(agent("a", { backgroundWork: { count: 3 } }) as never).waitingOn).toBe(3);
    expect(toConversation(agent("a") as never).waitingOn).toBe(0);
    expect(toConversation(agent("a", { waitingOn: 2, archivedAt: "2026-12-01T00:00:00Z" }) as never).waitingOn).toBe(0);
  });
  it("marks pending permissions and errors as needing the owner", () => {
    expect(toConversation(agent("a", { pendingPermissions: [{ id: "p" }] }) as never).needsYou).toBe("permission");
    expect(toConversation(agent("a", { status: "error" }) as never).needsYou).toBe("error");
    expect(toConversation(agent("a", { status: "running" }) as never).needsYou).toBeNull();
  });

  it("summarizes pending requests with the command or file they touch", () => {
    const requests = [
      { id: "p1", kind: "tool", name: "Bash", detail: { type: "shell", command: "npm test" } },
      { id: "p2", kind: "tool", name: "Edit", title: "Edit a file", detail: { type: "edit", filePath: "/repo/a.ts" } },
      { id: "p3", kind: "question", name: "AskUser", description: "Which branch?" },
      { id: "p4", kind: "tool", name: "Bash", detail: { type: "shell", command: "x".repeat(900) } },
    ];
    const conversation = toConversation(agent("a", { pendingPermissions: requests, metadata: { botwise: { botId: "scout-aaaaaa", source: "env" } } }) as never);
    expect(conversation.source).toBe("env");
    expect(conversation.requests).toHaveLength(3);
    // A chat from outside never offers Always allow.
    expect(conversation.requests[0]).toMatchObject({ id: "p1", kind: "tool", title: "Bash", detail: "npm test", actions: [], answerable: true, rememberable: false });
    const owner = toConversation(agent("b", { cwd: "/repo", pendingPermissions: requests, metadata: { botwise: { botId: "scout-aaaaaa", source: "app" } } }) as never);
    expect(owner.requests[0]).toMatchObject({ rememberable: true, cwd: "/repo" });
    const run = toConversation(agent("c", { pendingPermissions: requests, metadata: { botwise: { botId: "scout-aaaaaa", automation: "a1" } } }) as never);
    expect(run.requests[0].rememberable).toBe(false);
    expect(conversation.requests[1]).toMatchObject({ title: "Edit a file", detail: "/repo/a.ts", answerable: false, rememberable: false });
    expect(conversation.requests[2]).toMatchObject({ kind: "question", detail: "Which branch?", answerable: false });
  });

  it("shows a memory note the bot wants to save, and lets the owner answer it", () => {
    const request = { id: "m", kind: "tool", name: "mcp__paseo__bot_remember", input: { note: "main is the default branch" }, detail: { type: "unknown" } };
    expect(toConversation(agent("a", { pendingPermissions: [request] }) as never).requests[0]).toMatchObject({ title: "Save to memory", detail: "main is the default branch", answerable: true, rememberable: false });
  });

  it("reads the memory tool from the structured MCP identity, and never from another server", () => {
    const own = { id: "m", kind: "tool", name: "paseo.bot_remember", mcp: { server: "paseo", tool: "bot_remember" }, input: { note: "main is the default branch" }, detail: { type: "unknown" } };
    const other = { ...own, id: "o", name: "bot_remember", mcp: { server: "other", tool: "bot_remember" } };
    const [mine, theirs] = toConversation(agent("a", { pendingPermissions: [own, other] }) as never).requests;
    expect(mine).toMatchObject({ title: "Save to memory", detail: "main is the default branch", answerable: true });
    expect(theirs).toMatchObject({ answerable: false });
    expect(theirs.title).not.toBe("Save to memory");
  });

  it("clips long details and keeps the last error only for errored agents", () => {
    const long = toConversation(agent("a", { pendingPermissions: [{ id: "p", kind: "tool", name: "Bash", detail: { type: "shell", command: "x".repeat(900) } }] }) as never);
    expect(long.requests[0].detail).toHaveLength(500);
    expect(long.requests[0].answerable).toBe(false);
    expect(long.source).toBe("app");
    expect(toConversation(agent("a", { status: "error", lastError: "boom" }) as never).lastError).toBe("boom");
    expect(toConversation(agent("a", { status: "idle", lastError: "old" }) as never).lastError).toBeNull();
  });

  it("does not report an archived agent as needing the owner", () => {
    expect(toConversation(agent("a", { status: "error", archivedAt: "2026-11-29" }) as never)).toMatchObject({ needsYou: null, archived: true });
  });
});

describe("collectConversations", () => {
  it("groups bound agents by bot across pages and ignores unbound ones", async () => {
    const pages = [
      { entries: [{ agent: agent("a", { metadata: { botwise: { botId: "scout-aaaaaa" } } }) }, { agent: agent("b") }], pageInfo: { hasMore: true, nextCursor: "c1" } },
      { entries: [{ agent: agent("cc", { metadata: { botwise: { botId: "scout-aaaaaa" } } }) }], pageInfo: { hasMore: false, nextCursor: null } },
    ];
    const cursors: Array<string | undefined> = [];
    const list = async (options: { page: { limit: number; cursor?: string }; filter: { includeArchived: boolean; includeBackground: boolean } }) => {
      expect(options.filter).toEqual({ includeArchived: true, includeBackground: true });
      cursors.push(options.page.cursor);
      return pages[cursors.length - 1] as never;
    };
    const result = await collectConversations(list, 1000);
    expect(cursors).toEqual([undefined, "c1"]);
    expect(result.truncated).toBe(false);
    expect(result.byBot.get("scout-aaaaaa")?.map((c) => c.agentId)).toEqual(["cc", "a"]);
  });

  it("stops at the scan limit and reports truncation", async () => {
    const list = async () => ({ entries: [{ agent: agent("a") }, { agent: agent("b") }], pageInfo: { hasMore: true, nextCursor: "next" } }) as never;
    const result = await collectConversations(list, 4, 2);
    expect(result.truncated).toBe(true);
  });
});

describe("providerOptions", () => {
  const snapshot = {
    entries: [
      { provider: "codex", label: "Codex", status: "ready", enabled: true, modes: [{ id: "auto-review", label: "Auto-review" }], models: [{ id: "gpt-6-luna", label: "GPT 6 Luna", isDefault: true }, { id: "hidden", label: "Hidden", isSelectable: false }] },
      { provider: "claude", label: "Claude", status: "ready", enabled: true, modes: [] },
      { provider: "opencode", label: "OpenCode", status: "ready", enabled: true, modes: [] },
      { provider: "copilot", label: "Copilot", status: "ready", enabled: true, modes: [] },
      { provider: "pi", label: "Pi", status: "unavailable", enabled: false, modes: [] },
      { provider: "loading-one", label: "Loading", status: "loading", enabled: true },
    ],
  };

  it("offers only providers known to receive instructions, and explains the rest", () => {
    const options = providerOptions(snapshot as never);
    expect(options.map((o) => [o.id, o.supported])).toEqual([
      ["codex", true],
      ["claude", true],
      ["opencode", true],
      ["copilot", false],
    ]);
    expect(options.find((o) => o.id === "opencode")?.note).toMatch(/not yet tested/);
    expect(options.find((o) => o.id === "copilot")?.note).toMatch(/not known to receive bot instructions/);
    expect(options.find((o) => o.id === "codex")?.modes).toEqual([{ id: "auto-review", label: "Auto-review" }]);
    expect(options.find((o) => o.id === "codex")).toMatchObject({ models: [{ id: "gpt-6-luna", label: "GPT 6 Luna" }], defaultModel: "gpt-6-luna" });
  });
});
