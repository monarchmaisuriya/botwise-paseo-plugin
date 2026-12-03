// Web only. Keeps the Bot chats section directly above the workspace list and its toolbar:
// - Paseo's own sidebar: the section moves to the top of the list's column, just above "Workspaces", so header rows
//   that other plugins add after it (Morphise's Quick Chat, Workbench, Tasks) stay above it.
// - A plugin sidebar view: use Morphise's optional ordered Bots slot, otherwise the top of the view.
// - Morphise's app rail turns the header rows into an icon column ([data-morphise-rail="nav"]); the list's column is then
//   marked [data-morphise-rail="content"] and the section moves to its top the same way.
// It always goes inside the element that holds the list, never beside it: Morphise's rail labels the box's direct
// children, and a new child there would be taken for the content column. It is put back under its anchor when none of
// these apply any more. Its empty anchor remains a zero-footprint navigation slot.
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

// Where the section belongs right now (as the first child of `parent`); null means under its own anchor. Everything is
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
  const bottomSlot = view?.querySelector('[data-testid="morphise-bots-slot"]') ?? null;
  if (usable(bottomSlot)) return { parent: bottomSlot, before: bottomSlot.firstChild };
  if (usable(view)) return { parent: view, before: view.firstChild };
  // Morphise's app rail marks the list's column; Paseo's list is the column child after the header rows and separator.
  const content = column.matches(RAIL_BOX) ? column.querySelector(RAIL_CONTENT) : null;
  if (usable(content)) return { parent: content, before: content.firstChild };
  let list = navChild?.nextElementSibling ?? null;
  while (list && list.matches(NAV_SEPARATOR)) list = list.nextElementSibling;
  if (usable(list)) return { parent: list, before: list.firstChild };
  return null;
}

// Moves only when the destination changes, never competing with another section for first-child position. Observe
// the connected page so a replaced sidebar can be found; updates are coalesced into one animation frame. Cleanup
// restores React's original parent before the anchor is removed.
export function liftOutOfRail(anchorRef: unknown, bodyRef: unknown): (() => void) | undefined {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined" || typeof requestAnimationFrame === "undefined" || !anchorRef || !bodyRef) return undefined;
  const anchor = anchorRef as Element;
  const body = bodyRef as Element;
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
    } else {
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
  };
}
