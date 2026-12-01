import { describe, expect, it } from "vitest";
import { botSchema } from "../shared/bots";
import { collectConversations, toConversation } from "./conversations";
import { providerOptions } from "./providers";
import { hubTrigger } from "./hub";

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
    expect(conversation.requests[0]).toEqual({ id: "p1", kind: "tool", title: "Bash", detail: "npm test", actions: [], answerable: true });
    expect(conversation.requests[1]).toMatchObject({ title: "Edit a file", detail: "/repo/a.ts", answerable: false });
    expect(conversation.requests[2]).toMatchObject({ kind: "question", detail: "Which branch?", answerable: false });
  });

  it("shows a memory note the bot wants to save, and lets the owner answer it", () => {
    const request = { id: "m", kind: "tool", name: "mcp__paseo__bot_remember", input: { note: "main is the default branch" }, detail: { type: "unknown" } };
    expect(toConversation(agent("a", { pendingPermissions: [request] }) as never).requests[0]).toMatchObject({ title: "Save to memory", detail: "main is the default branch", answerable: true });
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

describe("hubTrigger", () => {
  const bot = botSchema.parse({ id: "scout-aaaaaa", name: "Scout", purpose: "Triage", provider: "codex", model: "gpt-6-luna", modeId: "auto-review", cwd: "/Users/me/app", enabled: true, createdAt: "", updatedAt: "" });

  it("binds the trigger to the bot through run.env and frames the event as untrusted", () => {
    const { fileName, yaml } = hubTrigger(bot, "slack");
    expect(fileName).toBe(".paseo/triggers/scout-aaaaaa-slack.yml");
    expect(yaml).toContain("name: scout-aaaaaa-slack");
    expect(yaml).toContain("  slack.mention:");
    expect(yaml).toContain("      from_users: [REPLACE_WITH_YOUR_SLACK_MEMBER_ID]");
    expect(yaml).toContain("    cwd: /Users/me/app");
    expect(yaml).toContain("    provider: codex\n    model: gpt-6-luna\n    mode: auto-review");
    expect(yaml).toContain("    PASEO_BOT: scout-aaaaaa");
    expect(yaml).toContain("<untrusted-request>\n    ${{ paseo.prompt }}\n    </untrusted-request>");
  });

  it("uses a recurrence for schedules and no sender filter for webhooks", () => {
    expect(hubTrigger(bot, "schedule").yaml).toContain("    recurrence:");
    expect(hubTrigger(bot, "webhook").yaml).toContain("  webhook.received: {}");
    expect(hubTrigger(bot, "webhook").yaml).not.toContain("from_users");
  });

  it("refuses a working folder that Hub cannot accept", () => {
    expect(() => hubTrigger({ ...bot, cwd: "C:\\work" }, "github")).toThrow(/absolute path starting with \//);
  });

  it("adds the people in Who can ask as allowed senders", () => {
    const yaml = hubTrigger({ ...bot, whoCanAsk: ["U0AB12", "maya dev"] }, "slack").yaml;
    expect(yaml).toContain('      from_users: [REPLACE_WITH_YOUR_SLACK_MEMBER_ID, U0AB12, "maya dev"]');
  });

  it("quotes values that would break YAML", () => {
    expect(hubTrigger({ ...bot, cwd: "/Users/me/my app: v2" }, "github").yaml).toContain('    cwd: "/Users/me/my app: v2"');
  });
});
