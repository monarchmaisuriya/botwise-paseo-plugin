import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { BotChat } from "../shared/bots";
import { chatMenuActions, chatState, chatTitle, chatTooltip, inactiveChat, modelName, providerName, shortAge } from "./bot-chats-model";
import { lastAssistantText, plainLine } from "./chat-preview";
import { providerIcon } from "./provider-icons";
import { liftOutOfRail, placeFor } from "./rail-lift";
import { sidebarSettings } from "../shared/bots";

const chat = (agentId: string, fields: Partial<BotChat> = {}): BotChat => ({ agentId, botId: "scout-aaaaaa", botName: "Scout", avatar: { mascot: "spark", color: "#b3dbf4" }, title: null, status: "idle", needsYou: null, updatedAt: "2026-12-01T10:00:00Z", source: "app", workspaceId: null, provider: "claude", model: "claude-opus-5", pending: 0, ...fields });

describe("Bot chats section", () => {
  it("uses an avatarless two-line row with one leading status and regular workspace typography", () => {
    const source = readFileSync(new URL("./bot-chats.tsx", import.meta.url), "utf8");
    const row = source.slice(source.indexOf("function ChatRow("), source.indexOf("export function BotChatsSection"));
    expect(row).not.toContain("BotAvatar");
    expect(row.match(/<StatusIndicator\b/g)).toHaveLength(1);
    expect(row).toContain('width: 24');
    expect(row).toContain('size={12}');
    expect(row.match(/<Text\b/g)).toHaveLength(2);
    expect(row.match(/numberOfLines=\{1\}/g)).toHaveLength(2);
    expect(row).toContain('fontWeight: "400"');
    expect(row).toContain('fontSize: touch ? 15 : 14');
    expect(row).toContain('lineHeight: 20');
    expect(row).toContain('current || focused || rowHovered || menuHovered ? c.foreground : c.foregroundMuted');
    expect(row).toContain('place?.branch || place?.workspace');
    expect(row).toContain('`${chat.botName} · ${location}` : state.text');
    expect(row).toContain('paddingVertical: 8');
    expect(row).toContain('paddingLeft: 16');
    expect(row).toContain('paddingRight: 12');
    expect(row).toContain('marginHorizontal: 8');
    expect(row).toContain('borderRadius: 8');
    expect(row).not.toMatch(/borderLeft|attentionColor|waitingRow|toneColor/);
  });
  it("keeps chat and menu buttons independent while preserving spoken details and bot actions", () => {
    const source = readFileSync(new URL("./bot-chats.tsx", import.meta.url), "utf8");
    const row = source.slice(source.indexOf("function ChatRow("), source.indexOf("export function BotChatsSection"));
    const main = row.slice(row.indexOf("<Pressable"), row.indexOf("</Pressable>") + "</Pressable>".length);
    expect(main.match(/<Pressable\b/g)).toHaveLength(1);
    expect(row).toMatch(/<\/Pressable>\s*<Pressable/);
    expect(row).toContain('name="EllipsisVertical"');
    expect(main).toContain('onPress={onOpen}');
    expect(main).toContain('onLongPress={onMenu}');
    expect(main).toContain('name: "openBot"');
    expect(main).toContain('onOpenBot()');
    expect(main).toContain('tooltip.split("\\n").slice(1).join(". ")');
    expect(row).toContain('chatTooltip(chat, place, preview, now)');
    expect(row).toContain('opacity: dim ? mutedOpacity / 100 : 1');
    expect(row).toContain('filter: "grayscale(1)"');
    expect(row).toMatch(/<View style=\{\{ width: 24[^\n]+\}\}>\s*<StatusIndicator state=\{indicator\} colors=\{indicatorColors\}/);
  });
  it("uses the host sidebar row for Bots instead of a custom heading", () => {
    const source = readFileSync(new URL("./bot-chats.tsx", import.meta.url), "utf8");
    const heading = source.slice(source.indexOf('testID="botwise-bot-chats"'), source.indexOf('{folded || chats.length === 0'));
    expect(heading).toContain('<SidebarRow');
    expect(heading).toContain('icon="Bot"');
    expect(heading).toContain('label="Bots"');
    expect(heading).toContain('onPress={toggleFold}');
    expect(heading).not.toContain('testID="botwise-heading-icon"');
    expect(heading).toContain('accessibilityState={{ expanded: !folded }}');
    expect(heading).toContain('aria-expanded={!folded}');
    expect(heading).toContain('waiting ? "needs_input" : failed ? "failed" : unread ? "attention" : "running"');
    expect(heading).not.toContain('fontSize: 12');
  });
  it("migrates muted opacity to 75 percent and validates the configurable range", () => {
    expect(sidebarSettings.schema.parse({ muteInactiveChats: true, chatCount: 5 }).mutedChatOpacity).toBe(75);
    expect(sidebarSettings.schema.parse({ mutedChatOpacity: 25 }).mutedChatOpacity).toBe(25);
    expect(sidebarSettings.schema.parse({ mutedChatOpacity: 100 }).mutedChatOpacity).toBe(100);
    expect(sidebarSettings.schema.safeParse({ mutedChatOpacity: 0 }).success).toBe(false);
    expect(sidebarSettings.schema.safeParse({ mutedChatOpacity: 105 }).success).toBe(false);
    expect(sidebarSettings.schema.safeParse({ mutedChatOpacity: 76 }).success).toBe(false);
    expect(sidebarSettings.schema.safeParse({ mutedChatOpacity: "75" }).success).toBe(false);
  });
  it("only treats settled chats without attention as inactive", () => {
    expect(inactiveChat(chat("idle"))).toBe(true);
    expect(inactiveChat(chat("closed", { status: "closed" }))).toBe(true);
    expect(inactiveChat(chat("running", { status: "running" }))).toBe(false);
    expect(inactiveChat(chat("starting", { status: "initializing" }))).toBe(false);
    expect(inactiveChat(chat("error", { status: "error" }))).toBe(false);
    expect(inactiveChat(chat("approval", { needsYou: "permission" }))).toBe(false);
    expect(inactiveChat(chat("unread"), true)).toBe(false);
  });
  it("defaults old device settings to three chats without losing attention mode", () => {
    expect(sidebarSettings.schema.parse({ show: "all" })).toEqual({ show: "all", chatCount: 3, chatSort: "attention", muteInactiveChats: false, mutedChatOpacity: 75 });
  });
  it("rejects chat counts outside the supported range and drops the retired activity window", () => {
    expect(sidebarSettings.schema.safeParse({ chatCount: 0 }).success).toBe(false);
    expect(sidebarSettings.schema.safeParse({ chatCount: 11 }).success).toBe(false);
    expect(sidebarSettings.schema.safeParse({ chatCount: 2.5 }).success).toBe(false);
    expect(sidebarSettings.schema.parse({ chatActivity: "24h" })).not.toHaveProperty("chatActivity");
    expect(sidebarSettings.schema.parse({ chatCount: 10 }).chatCount).toBe(10);
  });
  it("shows a short age", () => {
    const now = Date.parse("2026-12-01T10:00:00Z");
    expect(["2026-12-01T09:59:40Z", "2026-12-01T09:55:00Z", "2026-12-01T07:00:00Z", "2026-11-28T10:00:00Z", "2026-11-10T10:00:00Z"].map((iso) => shortAge(iso, now))).toEqual(["now", "5m", "3h", "3d", "3w"]);
  });

  it("drops the bot's name from the chat title, which the row already shows", () => {
    expect(chatTitle(chat("a", { title: "Scout · Home Chat" }))).toBe("Home Chat");
    expect(chatTitle(chat("a", { title: "scout: #eng" }))).toBe("#eng");
    expect(chatTitle(chat("a", { title: "Fix the login test" }))).toBe("Fix the login test");
    expect(chatTitle(chat("a", { title: "Scout · " }))).toBe("Scout ·");
    expect(chatTitle(chat("a", { title: null }))).toBe("New chat");
  });

  it("names every state explicitly with its tone", () => {
    expect(chatState(chat("a"))).toEqual({ text: "Scout · Idle / Done", tone: "muted" });
    expect(chatState(chat("a", { status: "running" }))).toEqual({ text: "Scout · Working", tone: "active" });
    expect(chatState(chat("a", { needsYou: "permission" }))).toEqual({ text: "Scout · Needs input", tone: "warning" });
    expect(chatState(chat("a", { needsYou: "error" }))).toEqual({ text: "Scout · Failed", tone: "danger" });
    expect(chatState(chat("a", { source: "env" }))).toEqual({ text: "Scout · Idle / Done · from outside", tone: "muted" });
  });
});

// A fake element tree with just what placeFor reads.
type Node = { attrs: Record<string, string>; parent: Node | null; children: Node[] };
const unwrap = (value: unknown) => (value as { node: Node }).node;
const node = (attrs: Record<string, string> = {}, children: Node[] = []): Node => {
  const value: Node = { attrs, parent: null, children };
  for (const child of children) child.parent = value;
  return value;
};
const matches = (n: Node, selector: string) => {
  const [, name, val] = /^\[([\w-]+)="([^"]*)"\]$/.exec(selector)!;
  return n.attrs[name] === val;
};
const element = (n: Node): never =>
  ({
    closest: (selector: string) => {
      for (let step: Node | null = n; step; step = step.parent) if (matches(step, selector)) return element(step);
      return null;
    },
    querySelector: (selector: string) => {
      const walk = (from: Node): Node | null => {
        for (const child of from.children) {
          if (matches(child, selector)) return child;
          const found = walk(child);
          if (found) return found;
        }
        return null;
      };
      const found = walk(n);
      return found ? element(found) : null;
    },
    get parentElement() {
      return n.parent ? element(n.parent) : null;
    },
    get nextElementSibling() {
      const siblings = n.parent?.children ?? [];
      const next = siblings[siblings.indexOf(n) + 1];
      return next ? element(next) : null;
    },
    matches: (selector: string) => matches(n, selector),
    contains: (other: unknown) => {
      for (let step: Node | null = unwrap(other); step; step = step.parent) if (step === n) return true;
      return false;
    },
    get firstChild() {
      return n.children[0] ? element(n.children[0]) : null;
    },
    node: n,
  }) as never;

describe("row details", () => {
  it("names the provider and model", () => {
    expect(providerName("claude")).toBe("Claude Code");
    expect(providerName("codex/gpt-5")).toBe("Codex");
    expect(modelName("claude-opus-5")).toBe("Opus 5");
    expect(modelName("claude-sonnet-4-5")).toBe("Sonnet 4.5");
    expect(modelName("gpt-5")).toBe("gpt-5");
  });

  it("has a mark for Paseo's built-in providers and none for others", () => {
    expect(providerIcon("claude")).toMatch(/^<svg [^>]*fill="currentColor"/);
    expect(providerIcon("codex/gpt-5")).toMatch(/^<svg /);
    expect(providerIcon("someone-else")).toBeNull();
  });

  it("puts every fact in the tooltip, one per line", () => {
    const now = Date.parse("2026-12-01T10:05:00Z");
    const text = chatTooltip(chat("a", { title: "Scout · Home Chat", needsYou: "permission", pending: 2 }), { branch: "fix-login", workspace: "work", project: "acme", additions: 12, deletions: 3 }, "Looks good overall", now);
    expect(text.split("\n")).toEqual(["Home Chat", "Scout · Needs input · updated 5m ago", "2 requests waiting for your approval", "Claude Code · Opus 5", "acme · fix-login", "+12 −3 lines changed", "“Looks good overall”"]);
    expect(chatTooltip(chat("a", { title: "Scout · Home Chat" }), { branch: null, workspace: "home", project: "home", additions: 0, deletions: 0 }, null, now).split("\n")).toEqual(["Home Chat", "Scout · Idle / Done · updated 5m ago", "Claude Code · Opus 5", "home"]);
  });

  it("previews the bot's last message as one plain line", () => {
    const entries = [
      { item: { type: "user_message", text: "hi" } },
      { item: { type: "assistant_message", text: "**Bottom line:** the ", messageId: "m1" } },
      { item: { type: "assistant_message", text: "plan is `ready`.\n\n- one", messageId: "m1" } },
    ];
    expect(plainLine(lastAssistantText(entries)!)).toBe("Bottom line: the plan is ready. one");
    expect(lastAssistantText([{ item: { type: "user_message", text: "x" } }])).toBeNull();
    expect(plainLine("a".repeat(200), 10)).toBe("aaaaaaaaa…");
  });
});

describe("row menu", () => {
  it("offers the chat, the bot's page, its chats and settings, copying the ID, and archiving last", () => {
    const opened: unknown[] = [];
    const actions = chatMenuActions(chat("agent-7"), { openChat: () => opened.push("chat"), openScreen: (input) => opened.push(input), copy: (text) => opened.push(`copy:${text}`), archive: async () => void opened.push("archive") });
    expect(actions.map((action) => action.label)).toEqual(["Open chat", "Open Scout", "All Scout chats", "Bot settings", "Copy chat ID", "Archive chat"]);
    expect(actions.every((action) => action.hint.length > 0)).toBe(true);
    for (const action of actions) void action.run();
    expect(opened).toEqual(["chat", { screenId: "bot", params: { botId: "scout-aaaaaa" } }, { screenId: "bot", params: { botId: "scout-aaaaaa", tab: "chats" } }, { screenId: "bot", params: { botId: "scout-aaaaaa", tab: "settings" } }, "copy:agent-7", "archive"]);
    expect(actions.at(-1)?.danger).toBe(true);
  });
});

describe("placement above the workspaces", () => {
  it("does nothing when browser APIs are unavailable", () => {
    expect(liftOutOfRail({}, {})).toBeUndefined();
  });

  it("finds the list outside a chrome wrapper instead of moving chats into their own navigation", () => {
    const anchor = node();
    const toolbar = node();
    const list = node({}, [toolbar]);
    node({}, [node({}, [node({ "data-testid": "sidebar-nav-scroll" }, [anchor]), node({ "data-testid": "sidebar-nav-separator" })]), list, node({ "data-testid": "sidebar-footer" })]);
    expect(unwrap(placeFor(element(anchor))!.parent)).toBe(list);
  });

  it("goes to the top of Morphise's content column with Paseo's own list and the app rail", () => {
    const anchor = node();
    const toolbar = node();
    const content = node({ "data-morphise-rail": "content" }, [toolbar]);
    node({ "data-morphise-rail": "box" }, [node({ "data-morphise-rail": "nav", "data-testid": "sidebar-nav-scroll" }, [anchor]), content]);
    const place = placeFor(element(anchor))!;
    expect(unwrap(place.parent)).toBe(content);
    expect(unwrap(place.before)).toBe(toolbar);
  });

  it("goes to the top inside a plugin sidebar view, with or without the rail", () => {
    const anchor = node();
    const toolbar = node();
    const view = node({ "data-testid": "plugin-sidebar-view" }, [toolbar]);
    node({}, [node({ "data-testid": "sidebar-nav-scroll" }, [node({}, [anchor])]), node({}, [view])]);
    const place = placeFor(element(anchor))!;
    expect(unwrap(place.parent)).toBe(view);
    expect(unwrap(place.before)).toBe(toolbar);

    const railAnchor = node();
    const railView = node({ "data-testid": "plugin-sidebar-view", "data-morphise-rail": "after" }, [node()]);
    node({ "data-morphise-rail": "box" }, [node({ "data-morphise-rail": "nav", "data-testid": "sidebar-nav-scroll" }, [railAnchor]), node({ "data-morphise-rail": "content" }), railView]);
    expect(unwrap(placeFor(element(railAnchor))!.parent)).toBe(railView);
  });

  it("goes to the top of Paseo's own list column, past the header separator", () => {
    const anchor = node();
    const heading = node();
    const list = node({}, [heading]);
    node({}, [node({ "data-testid": "sidebar-nav-scroll" }, [node({}, [anchor]), node()]), node({ "data-testid": "sidebar-nav-separator" }), list]);
    const place = placeFor(element(anchor))!;
    expect(unwrap(place.parent)).toBe(list);
    expect(unwrap(place.before)).toBe(heading);
  });

  it("stays under its anchor outside a sidebar", () => {
    expect(placeFor(element(node({}, [])))).toBeNull();
  });
});

describe("picture picker", () => {
  it("names every colour, so tooltips and screen readers never read a hex code", async () => {
    const { AVATAR_COLORS } = await import("../shared/bots");
    const names = ["Sky", "White", "Lavender", "Pink", "Peach", "Butter", "Sage", "Mint", "Slate", "Charcoal", "Ink"];
    expect(AVATAR_COLORS).toHaveLength(names.length);
  });
});
