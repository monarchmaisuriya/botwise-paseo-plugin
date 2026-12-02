import { describe, expect, it } from "vitest";
import type { BotChat } from "../shared/bots";
import { chatState, chatTitle, shortAge } from "./bot-chats-model";
import { placeFor } from "./rail-lift";

const chat = (agentId: string, fields: Partial<BotChat> = {}): BotChat => ({ agentId, botId: "scout-aaaaaa", botName: "Scout", avatar: { mascot: "spark", color: "#b3dbf4" }, title: null, status: "idle", needsYou: null, updatedAt: "2026-12-01T10:00:00Z", source: "app", ...fields });

describe("Bot chats section", () => {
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

  it("says only a state worth reading, with its tone", () => {
    expect(chatState(chat("a"))).toEqual({ text: "Scout", tone: "muted" });
    expect(chatState(chat("a", { status: "running" }))).toEqual({ text: "Scout · Working", tone: "active" });
    expect(chatState(chat("a", { needsYou: "permission" }))).toEqual({ text: "Scout · Needs your approval", tone: "warning" });
    expect(chatState(chat("a", { needsYou: "error" }))).toEqual({ text: "Scout · Stopped with an error", tone: "danger" });
    expect(chatState(chat("a", { source: "env" }))).toEqual({ text: "Scout · from outside", tone: "muted" });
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
    get firstChild() {
      return n.children[0] ? element(n.children[0]) : null;
    },
    node: n,
  }) as never;

describe("placement above the workspaces", () => {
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
