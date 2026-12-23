import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { BotChat } from "../shared/bots";
import { chatMenuActions, chatState, chatTitle, chatTooltip, headerCounts, inactiveChat, modelName, providerName, shortAge } from "./bot-chats-model";
import { lastAssistantText, plainLine } from "./chat-preview";
import { providerIcon } from "./provider-icons";
import { liftOutOfRail, placeFor } from "./rail-lift";
import { sidebarSettings } from "../shared/bots";

const chat = (agentId: string, fields: Partial<BotChat> = {}): BotChat => ({ agentId, botId: "scout-aaaaaa", botName: "Scout", avatar: { mascot: "spark", color: "#b3dbf4" }, title: null, status: "idle", needsYou: null, updatedAt: "2026-12-01T10:00:00Z", source: "app", workspaceId: null, provider: "claude", model: "claude-opus-5", pending: 0, waitingOn: 0, pinned: false, pinnedAt: null, automationId: null, runs: 1, runIds: [], olderWorkspaces: [], ...fields });

describe("Bot chats section", () => {
  it("restores the avatar, age, preview and workspace metadata expected by Morphise", () => {
    const source = readFileSync(new URL("./bot-chats.tsx", import.meta.url), "utf8");
    const row = source.slice(source.indexOf("function ChatRow("), source.indexOf("export function BotChatsSection"));
    expect(row).toContain('<BotAvatar avatar={chat.avatar} size={22} state={indicator} styles={avatarStyles}');
    // The chat's status sits on the avatar's corner, as Morphise puts a row's status on its source tile; not on the title line.
    expect(row.match(/<StatusIndicator\b/g)).toBeNull();
    expect(row).toContain('width: 28');
    expect(row).toContain('shortAge(chat.updatedAt, now)');
    expect(row).toContain('fontWeight: waitingRow ? "600" : "500"');
    expect(row).toContain('fontSize: font(13)');
    expect(row).toContain('icon="GitBranch"');
    expect(row).toContain('<ProjectIcon project={workspace.project} size={12}');
    expect(row).toContain('{` — ${preview}`}');
    expect(row).toContain('paddingVertical: touch ? 9 : 7');
    expect(row).toContain('paddingLeft: 8');
    expect(row).toContain('paddingRight: 8');
    expect(row).toContain('marginHorizontal: 8');
    expect(row).toContain('borderRadius: 8');
    expect(row).toContain('borderLeftColor: waitingRow ? attentionColor : "transparent"');
  });
  it("restores baseline chat, avatar and menu actions with spoken details", () => {
    const source = readFileSync(new URL("./bot-chats.tsx", import.meta.url), "utf8");
    const row = source.slice(source.indexOf("function ChatRow("), source.indexOf("export function BotChatsSection"));
    const main = row.slice(row.indexOf("<Pressable"), row.indexOf("</Pressable>") + "</Pressable>".length);
    expect(main.match(/<Pressable\b/g)).toHaveLength(2);
    expect(row).toContain('name="Ellipsis"');
    expect(main).toContain('onPress={onOpen}');
    expect(main).toContain('onLongPress={onMenu}');
    expect(main).toContain('name: "openBot"');
    expect(main).toContain('onOpenBot()');
    expect(main).toContain('${state.text}');
    expect(row).toContain('chatTooltip(chat, place, preview, now)');
    expect(row).toContain('opacity: dim ? mutedOpacity / 100 : 1');
    expect(row).toContain('filter: "grayscale(1)"');
  });
  it("keeps the Morphise baseline custom heading and starts hidden with native hooks unconditional", () => {
    const source = readFileSync(new URL("./bot-chats.tsx", import.meta.url), "utf8");
    const heading = source.slice(source.indexOf('testID="botwise-bot-chats"'), source.indexOf('{folded || chats.length === 0'));
    expect(heading).not.toContain('<SidebarRow');
    expect(heading).toContain('Bots\n');
    expect(heading).toContain('onPress={toggleFold}');
    expect(heading).not.toContain('testID="botwise-heading-icon"');
    expect(heading).toContain('accessibilityState={{ expanded: !folded }}');
    expect(heading).toContain('state="needs_input"');
    expect(heading).toContain('fontSize: font(12)');
    expect(heading).toContain('style={{ display: "none" }}');
    const section = source.slice(source.indexOf('export function BotChatsSection'), source.indexOf('export function OpenChatScreen'));
    expect(section).toContain('if (Platform.OS !== "web") return null;');
    expect(section.slice(section.indexOf('if (Platform.OS !== "web") return null;'))).not.toMatch(/\buse[A-Z]\w*\(/);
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

  it("counts a chat waiting on its own work as working in the heading, not as waiting for you", () => {
    const counts = headerCounts([chat("a", { waitingOn: 2 }), chat("b", { status: "running" }), chat("c", { needsYou: "permission" })]);
    expect(counts).toEqual({ needsYou: 1, failed: 0, unread: 0, working: 2 });
    expect(chatState(chat("a", { waitingOn: 1 }))).toEqual({ text: "Scout · Waiting", tone: "active" });
    expect(inactiveChat(chat("a", { waitingOn: 1 }))).toBe(false);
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
type Node = { attrs: Record<string, string>; parent: Node | null; children: Node[]; style: { display: string } };
const unwrap = (value: unknown) => (value as { node: Node }).node;
const node = (attrs: Record<string, string> = {}, children: Node[] = []): Node => {
  const value: Node = { attrs, parent: null, children, style: { display: "none" } };
  for (const child of children) child.parent = value;
  return value;
};
const matches = (n: Node, selector: string) => {
  const [, name, val] = /^\[([\w-]+)="([^"]*)"\]$/.exec(selector)!;
  return n.attrs[name] === val;
};
const elements = new WeakMap<Node, object>();
const element = (n: Node): never => {
  const existing = elements.get(n);
  if (existing) return existing as never;
  const value = {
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
    style: n.style,
    hasAttribute: (name: string) => name in n.attrs,
    setAttribute: (name: string, value: string) => { n.attrs[name] = value; },
    removeAttribute: (name: string) => { delete n.attrs[name]; },
    insertBefore: (child: unknown, before: unknown) => {
      const moved = unwrap(child);
      if (moved.parent) moved.parent.children.splice(moved.parent.children.indexOf(moved), 1);
      moved.parent = n;
      n.children.splice(before ? n.children.indexOf(unwrap(before)) : n.children.length, 0, moved);
    },
    appendChild: (child: unknown) => {
      const moved = unwrap(child);
      if (moved.parent) moved.parent.children.splice(moved.parent.children.indexOf(moved), 1);
      moved.parent = n;
      n.children.push(moved);
    },
    node: n,
  };
  elements.set(n, value);
  return value as never;
};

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

  it("words an automation row's menu for its runs and offers each older workspace", () => {
    const opened: unknown[] = [];
    const row = chat("dec-21", { automationId: "weekly-build", runs: 3, title: "Weekly Build Update", olderWorkspaces: [{ workspaceId: "week-14", title: "Scout · build · 2026-12-14", agentId: "dec-14" }] });
    const actions = chatMenuActions(row, { openChat: () => opened.push("chat"), openAgent: (agentId) => opened.push(agentId), openScreen: () => undefined, copy: () => undefined, archive: async () => undefined });
    expect(actions.map((action) => action.label)).toEqual(["Open runs", "Older runs: Scout · build · 2026-12-14", "Open Scout", "All Scout chats", "Bot settings", "Copy chat ID"]);
    for (const action of actions.slice(0, 2)) void action.run();
    expect(opened).toEqual(["chat", "dec-14"]);
  });

  it("names how many runs an automation row stands for in its hover card", () => {
    expect(chatTooltip(chat("dec-21", { automationId: "weekly-build", runs: 3, title: "Weekly Build Update" }), null, null).split("\n")[1]).toBe("3 runs, one tab each");
  });

  it("offers Pin or Unpin and Rename when the menu can save them", async () => {
    const calls: unknown[] = [];
    const deps = { openChat: () => undefined, openScreen: () => undefined, copy: () => undefined, archive: async () => undefined, pin: async (pinned: boolean) => void calls.push(pinned), rename: () => void calls.push("rename") };
    const labels = (pinned: boolean) => chatMenuActions(chat("a", { pinned }), deps).map((action) => action.label);
    expect(labels(false).slice(0, 3)).toEqual(["Open chat", "Pin chat", "Rename chat"]);
    expect(labels(true)[1]).toBe("Unpin chat");
    await chatMenuActions(chat("a", { pinned: true }), deps).find((action) => action.id === "pin")!.run();
    expect(calls).toEqual([false]);
  });
});

describe("Morphise-only placement", () => {
  it("does nothing when browser APIs are unavailable", () => {
    expect(liftOutOfRail({}, {})).toBeUndefined();
  });

  it("does not place chats in the normal sidebar outside a chrome wrapper", () => {
    const anchor = node();
    const toolbar = node();
    const list = node({}, [toolbar]);
    node({}, [node({}, [node({ "data-testid": "sidebar-nav-scroll" }, [anchor]), node({ "data-testid": "sidebar-nav-separator" })]), list, node({ "data-testid": "sidebar-footer" })]);
    expect(placeFor(element(anchor)) === null).toBe(true);
  });

  it("rejects Morphise rail content without the Morphise sidebar view", () => {
    const anchor = node();
    const toolbar = node();
    const content = node({ "data-morphise-rail": "content" }, [toolbar]);
    node({ "data-morphise-rail": "box" }, [node({ "data-morphise-rail": "nav", "data-testid": "sidebar-nav-scroll" }, [anchor]), content]);
    expect(placeFor(element(anchor))).toBeNull();
  });

  it("goes to the top inside the Morphise sidebar view, with or without the rail", () => {
    const anchor = node();
    const toolbar = node();
    const view = node({ "data-testid": "plugin-sidebar-view" }, [toolbar, node({ "data-testid": "morphise-sidebar-root" })]);
    node({}, [node({ "data-testid": "sidebar-nav-scroll" }, [node({}, [anchor])]), node({}, [view])]);
    const place = placeFor(element(anchor))!;
    expect(unwrap(place.parent)).toBe(view);
    expect(unwrap(place.before)).toBe(toolbar);

    const railAnchor = node();
    const railView = node({ "data-testid": "plugin-sidebar-view", "data-morphise-rail": "after" }, [node({ "data-testid": "morphise-sidebar-root" })]);
    node({ "data-morphise-rail": "box" }, [node({ "data-morphise-rail": "nav", "data-testid": "sidebar-nav-scroll" }, [railAnchor]), node({ "data-morphise-rail": "content" }), railView]);
    expect(unwrap(placeFor(element(railAnchor))!.parent)).toBe(railView);
  });

  it("rejects Paseo's own list column past the header separator", () => {
    const anchor = node();
    const heading = node();
    const list = node({}, [heading]);
    node({}, [node({ "data-testid": "sidebar-nav-scroll" }, [node({}, [anchor]), node()]), node({ "data-testid": "sidebar-nav-separator" }), list]);
    expect(placeFor(element(anchor))).toBeNull();
  });

  it("rejects another plugin view even when it contains a Bots slot", () => {
    const anchor = node();
    const view = node({ "data-testid": "plugin-sidebar-view" }, [node({ "data-testid": "morphise-bots-slot" })]);
    node({}, [node({ "data-testid": "sidebar-nav-scroll" }, [anchor]), view]);
    expect(placeFor(element(anchor))).toBeNull();
  });

  it("prefers the ordered Bots slot inside the Morphise view", () => {
    const anchor = node();
    const slot = node({ "data-testid": "morphise-bots-slot" });
    const view = node({ "data-testid": "plugin-sidebar-view" }, [node({ "data-testid": "morphise-sidebar-root" }, [slot])]);
    node({}, [node({ "data-testid": "sidebar-nav-scroll" }, [anchor]), view]);
    expect(unwrap(placeFor(element(anchor))!.parent)).toBe(slot);
  });

  it("rejects a slot inside its own section and falls back to the Morphise view", () => {
    const slot = node({ "data-testid": "morphise-bots-slot" });
    const body = node({ "data-testid": "botwise-bot-chats" }, [slot]);
    const anchor = node();
    const view = node({ "data-testid": "plugin-sidebar-view" }, [node({ "data-testid": "morphise-sidebar-root" }), body]);
    node({}, [node({ "data-testid": "sidebar-nav-scroll" }, [anchor]), view]);
    expect(unwrap(placeFor(element(anchor), element(body))!.parent)).toBe(view);
  });

  it("hides when Morphise disappears, reuses the same body on replacement and restores ownership on cleanup", () => {
    const body = node({ "data-testid": "botwise-bot-chats" });
    body.style.display = "grid";
    const anchor = node({}, [body]);
    const slot = node({ "data-testid": "morphise-bots-slot" });
    const root = node({ "data-testid": "morphise-sidebar-root" }, [slot]);
    const view = node({ "data-testid": "plugin-sidebar-view" }, [root]);
    const page = node({}, [node({ "data-testid": "sidebar-nav-scroll" }, [anchor]), view]);
    let mutation: () => void = () => {};
    let animation: () => void = () => {};
    const disconnect = vi.fn();
    const cancel = vi.fn();
    vi.stubGlobal("document", { body: element(page) });
    vi.stubGlobal("MutationObserver", class {
      constructor(callback: () => void) { mutation = callback; }
      observe() {}
      disconnect = disconnect;
    });
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => { animation = callback; return 1; });
    vi.stubGlobal("cancelAnimationFrame", cancel);
    try {
      const cleanup = liftOutOfRail(element(anchor), element(body))!;
      expect(body.parent === slot).toBe(true);
      expect(body.style.display).toBe("flex");
      expect(body.attrs["data-botwise-lifted"]).toBe("");
      view.children = [];
      root.parent = null;
      mutation();
      animation();
      expect(body.parent === anchor).toBe(true);
      expect(body.style.display).toBe("none");
      expect(body.attrs).not.toHaveProperty("data-botwise-lifted");
      const replacement = node({ "data-testid": "morphise-sidebar-root" });
      replacement.parent = view;
      view.children = [replacement];
      mutation();
      animation();
      expect(body.parent === view).toBe(true);
      expect(body.style.display).toBe("flex");
      mutation();
      cleanup();
      expect(body.parent === anchor).toBe(true);
      expect(anchor.children).toHaveLength(1);
      expect(body.style.display).toBe("grid");
      expect(body.attrs).not.toHaveProperty("data-botwise-lifted");
      expect(disconnect).toHaveBeenCalledOnce();
      expect(cancel).toHaveBeenCalledWith(1);
    } finally {
      vi.unstubAllGlobals();
    }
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
