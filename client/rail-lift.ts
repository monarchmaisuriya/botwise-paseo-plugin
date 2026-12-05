// Web only. Bot chats belong only in Morphise's sidebar view, preferably its ordered Bots slot.
// Without that view the section stays hidden under its zero-footprint React-owned anchor.
//
// The plugin compiles without lib.dom (it also runs on React Native), so the DOM is typed here as far as it is used.
type Element = {
  parentElement: Element | null;
  firstChild: Element | null;
  closest(selector: string): Element | null;
  nextElementSibling: Element | null;
  matches(selector: string): boolean;
  querySelector(selector: string): Element | null;
  insertBefore(node: Element, before: Element | null): void;
  appendChild(node: Element): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  hasAttribute(name: string): boolean;
  contains(node: Element): boolean;
  style: { display: string };
};
type Observer = { observe(target: unknown, options: { childList: boolean; subtree: boolean; attributes: boolean; attributeFilter: string[] }): void; disconnect(): void };
declare const document: { body: unknown } | undefined;
declare const MutationObserver: (new (callback: () => void) => Observer) | undefined;
declare function requestAnimationFrame(callback: () => void): number;
declare function cancelAnimationFrame(handle: number): void;

export const RAIL_NAV = '[data-morphise-rail="nav"]';
export const RAIL_BOX = '[data-morphise-rail="box"]';
export const RAIL_CONTENT = '[data-morphise-rail="content"]';
export const PLUGIN_VIEW = '[data-testid="plugin-sidebar-view"]';
export const NAV_SCROLL = '[data-testid="sidebar-nav-scroll"]';
export const NAV_SEPARATOR = '[data-testid="sidebar-nav-separator"]';
export const LIFTED = "data-botwise-lifted";

export type Place = { parent: Element; before: Element | null } | null;

// Where the section belongs right now (as the first child of `parent`); null means hidden under its own anchor. Everything is
// looked up from the header rows' scroll container and its parent (the sidebar column), never the whole page.
export function placeFor(anchor: Element, body?: Element): Place {
  const usable = (target: Element | null): target is Element => Boolean(target) && target !== body && !target!.contains(anchor) && !(body && target!.closest('[data-testid="botwise-bot-chats"]'));
  const nav = anchor.closest(NAV_SCROLL);
  let column = nav?.parentElement ?? null;
  let navChild = nav;
  while (column && !column.querySelector('[data-testid="sidebar-footer"]') && !column.querySelector(PLUGIN_VIEW) && !column.matches(RAIL_BOX) && !navChild?.nextElementSibling) {
    navChild = column;
    column = column.parentElement;
  }
  // Older desktop layouts wrap the nav and separator together with the chrome.
  if (column && navChild?.nextElementSibling?.matches(NAV_SEPARATOR) && !navChild.nextElementSibling.nextElementSibling && column.parentElement?.querySelector('[data-testid="sidebar-footer"]')) {
    navChild = column;
    column = column.parentElement;
  }
  if (!nav || !column) return null;
  // A plugin sidebar view (Morphise's) replaces Paseo's list in the same column.
  const view = column.querySelector(PLUGIN_VIEW);
  if (!view?.querySelector('[data-testid="morphise-sidebar-root"]')) return null;
  const bottomSlot = view?.querySelector('[data-testid="morphise-bots-slot"]') ?? null;
  if (usable(bottomSlot)) return { parent: bottomSlot, before: bottomSlot.firstChild };
  if (usable(view)) return { parent: view, before: view.firstChild };
  return null;
}

// Moves only when the destination changes, never competing with another section for first-child position. Observe
// the connected page so a replaced sidebar can be found; updates are coalesced into one animation frame. Cleanup
// restores React's original parent before the anchor is removed.
export function liftOutOfRail(anchorRef: unknown, bodyRef: unknown): (() => void) | undefined {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined" || typeof requestAnimationFrame === "undefined" || !anchorRef || !bodyRef) return undefined;
  const anchor = anchorRef as Element;
  const body = bodyRef as Element;
  const originalDisplay = body.style.display;
  let frame: number | null = null;
  const observer = new MutationObserver(() => {
    frame ??= requestAnimationFrame(() => {
      frame = null;
      run();
    });
  });
  const run = () => {
    const place = placeFor(anchor, body);
    if (place) {
      if (body.parentElement !== place.parent) {
        place.parent.insertBefore(body, place.parent.firstChild);
      }
      if (!body.hasAttribute(LIFTED)) body.setAttribute(LIFTED, "");
      body.style.display = "flex";
    } else {
      body.style.display = "none";
      if (body.parentElement !== anchor) anchor.appendChild(body);
      if (body.hasAttribute(LIFTED)) body.removeAttribute(LIFTED);
    }
  };
  // Keep the observation root connected when Paseo replaces the entire sidebar.
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-morphise-rail", "data-testid"] });
  run();
  return () => {
    observer.disconnect();
    if (frame !== null) cancelAnimationFrame(frame);
    if (body.parentElement !== anchor) anchor.appendChild(body);
    body.removeAttribute(LIFTED);
    body.style.display = originalDisplay;
  };
}
