import { afterEach, describe, expect, it, vi } from "vitest";
import { isMorphiseSidebar, observeSidebarEnvironment } from "./sidebar-environment";

class Element {
  parentElement: Element | null = null;
  children: Element[];
  constructor(public attrs: Record<string, string> = {}, children: Element[] = []) {
    this.children = children;
    children.forEach((child) => { child.parentElement = this; });
  }
  get nextElementSibling(): Element | null {
    const siblings = this.parentElement?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  matches(selector: string): boolean {
    return selector.split(",").some((part) => {
      const match = part.trim().match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/)!;
      return match[1] in this.attrs && (match[2] === undefined || this.attrs[match[1]] === match[2]);
    });
  }
  closest(selector: string): Element | null {
    return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null;
  }
  querySelector(selector: string): Element | null {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const result = child.querySelector(selector);
      if (result) return result;
    }
    return null;
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("sidebar environment", () => {
  it.each(["left", "center", "right"])("recognizes an applied %s navigation group without a custom sidebar view", (alignment) => {
    const anchor = new Element();
    new Element({}, [new Element({ "data-testid": "sidebar-nav-scroll" }, [new Element({ "data-morphise-nav-group": alignment }, [anchor])]), new Element()]);
    expect(isMorphiseSidebar(anchor)).toBe(true);
  });

  it("does not mistake its own block or generated slot for an applied Morphise layout", () => {
    const anchor = new Element({ "data-morphise-nav-block": "", "data-morphise-nav-slot": "full" });
    new Element({}, [new Element({ "data-testid": "sidebar-nav-scroll" }, [anchor]), new Element()]);
    expect(isMorphiseSidebar(anchor)).toBe(false);
  });

  it("ignores Morphise in a different sidebar column", () => {
    const anchor = new Element();
    const normal = new Element({}, [new Element({ "data-testid": "sidebar-nav-scroll" }, [anchor]), new Element({ "data-testid": "sidebar-footer" })]);
    const other = new Element({ "data-morphise-rail": "box" }, [new Element({ "data-testid": "plugin-sidebar-view" }, [new Element({ "data-testid": "morphise-sidebar-root" })])]);
    new Element({}, [normal, other]);
    expect(isMorphiseSidebar(anchor)).toBe(false);
  });

  it("requires the actual Morphise root inside the local plugin view", () => {
    const anchor = new Element();
    const root = new Element({ "data-testid": "morphise-sidebar-root" });
    const view = new Element({ "data-testid": "plugin-sidebar-view" }, [root]);
    new Element({}, [new Element({ "data-testid": "sidebar-nav-scroll" }, [anchor]), view]);
    expect(isMorphiseSidebar(anchor)).toBe(true);
    view.attrs = {};
    expect(isMorphiseSidebar(anchor)).toBe(false);
    view.attrs = { "data-testid": "plugin-sidebar-view" };
    root.attrs = { "data-testid": "morphise-bots-slot" };
    expect(isMorphiseSidebar(anchor)).toBe(false);
  });

  it("recognizes rail box and nav markers without a view, but not rail content alone", () => {
    const anchor = new Element();
    const nav = new Element({ "data-testid": "sidebar-nav-scroll" }, [anchor]);
    const column = new Element({ "data-morphise-rail": "box" }, [nav, new Element()]);
    expect(isMorphiseSidebar(anchor)).toBe(true);
    column.attrs = { "data-morphise-rail": "content" };
    expect(isMorphiseSidebar(anchor)).toBe(false);
    nav.attrs["data-morphise-rail"] = "nav";
    expect(isMorphiseSidebar(anchor)).toBe(true);
  });

  it("recognizes navigation layout on the scroll container itself", () => {
    const anchor = new Element();
    new Element({}, [new Element({ "data-testid": "sidebar-nav-scroll", "data-morphise-nav-layout": "tiles" }, [anchor]), new Element()]);
    expect(isMorphiseSidebar(anchor)).toBe(true);
  });

  it.each(["stacked", "split", "tiles"])("recognizes an applied %s layout below the navigation scroll container", (layout) => {
    const anchor = new Element();
    new Element({}, [new Element({ "data-testid": "sidebar-nav-scroll" }, [new Element({ "data-morphise-nav-layout": layout }, [anchor])]), new Element()]);
    expect(isMorphiseSidebar(anchor)).toBe(true);
  });

  it("supports the older chrome wrapper without searching the whole page", () => {
    const anchor = new Element();
    const chrome = new Element({}, [new Element({ "data-testid": "sidebar-nav-scroll" }, [new Element({}, [anchor])]), new Element({ "data-testid": "sidebar-nav-separator" })]);
    const view = new Element({ "data-testid": "plugin-sidebar-view" }, [new Element({ "data-testid": "morphise-sidebar-root" })]);
    new Element({}, [chrome, view, new Element({ "data-testid": "sidebar-footer" })]);
    expect(isMorphiseSidebar(anchor)).toBe(true);
  });

  it("returns normal outside a sidebar and avoids browser APIs when absent", () => {
    expect(isMorphiseSidebar(new Element())).toBe(false);
    expect(observeSidebarEnvironment({}, () => {})).toBeUndefined();
  });

  it("detects synchronously, follows mutations and disconnects without observing its own block or styles", () => {
    const anchor = new Element({ "data-morphise-nav-block": "" });
    const nav = new Element({ "data-testid": "sidebar-nav-scroll" }, [anchor]);
    const page = new Element({}, [nav, new Element()]);
    const states: boolean[] = [];
    let mutation = () => {};
    let disconnected = false;
    let observed: unknown;
    vi.stubGlobal("document", { body: page });
    vi.stubGlobal("MutationObserver", class {
      constructor(callback: () => void) { mutation = callback; }
      observe(target: unknown, options: unknown) { observed = { target, options }; }
      disconnect() { disconnected = true; }
    });
    const cleanup = observeSidebarEnvironment(anchor, (value) => states.push(value))!;
    expect(states).toEqual([false]);
    nav.attrs["data-morphise-nav-layout"] = "split";
    mutation();
    delete nav.attrs["data-morphise-nav-layout"];
    mutation();
    expect(states).toEqual([false, true, false]);
    expect(observed).toEqual({ target: page, options: { childList: true, subtree: true, attributes: true, attributeFilter: ["data-testid", "data-morphise-rail", "data-morphise-nav-group", "data-morphise-nav-layout"] } });
    cleanup();
    expect(disconnected).toBe(true);
  });
});
