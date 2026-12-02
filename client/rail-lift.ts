// Web only. Keeps the Bot chats section directly above the workspace list and its toolbar:
// - Paseo's own sidebar: the section moves to the top of the list's column, just above "Workspaces", so header rows
//   that other plugins add after it (Morphise's Quick Chat, Workbench, Tasks) stay above it.
// - A plugin sidebar view (Morphise's): the section moves to the top inside the view ([data-testid="plugin-sidebar-view"]),
//   so it sits above the view's toolbar instead of between other header rows.
// - Morphise's app rail turns the header rows into an icon column ([data-morphise-rail="nav"]); the list's column is then
//   marked [data-morphise-rail="content"] and the section moves to its top the same way.
// It always goes inside the element that holds the list, never beside it: Morphise's rail labels the box's direct
// children, and a new child there would be taken for the content column. It is put back under its anchor when none of
// these apply any more. Morphise itself is not changed.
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
  const usable = (target: Element | null): target is Element => Boolean(target) && target !== body && !(body && target!.closest('[data-testid="botwise-bot-chats"]'));
  const nav = anchor.closest(NAV_SCROLL);
  const column = nav?.parentElement ?? null;
  if (!nav || !column) return null;
  // A plugin sidebar view (Morphise's) replaces Paseo's list in the same column.
  const view = column.querySelector(PLUGIN_VIEW);
  if (usable(view)) return { parent: view, before: view.firstChild };
  // Morphise's app rail marks the list's column; Paseo's list is the column child after the header rows and separator.
  const content = column.matches(RAIL_BOX) ? column.querySelector(RAIL_CONTENT) : null;
  if (usable(content)) return { parent: content, before: content.firstChild };
  let list = nav.nextElementSibling;
  while (list && list.matches(NAV_SEPARATOR)) list = list.nextElementSibling;
  if (usable(list)) return { parent: list, before: list.firstChild };
  return null;
}

// Moves `body` to its place whenever the sidebar changes, at most once per frame; returns the cleanup, which always
// puts it back under the anchor so React finds it where it left it. Only the sidebar column is observed (the page only
// until the anchor is inside the sidebar), and the observed element is rechecked on each run in case it is replaced.
export function liftOutOfRail(anchorRef: unknown, bodyRef: unknown): (() => void) | undefined {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined" || typeof requestAnimationFrame === "undefined" || !anchorRef || !bodyRef) return undefined;
  const anchor = anchorRef as Element;
  const body = bodyRef as Element;
  let frame: number | null = null;
  let watched: Element | null = null;
  // If another script keeps taking the same place, the two would swap every frame: after 20 moves in 2 s, stop moving.
  let moves: number[] = [];
  let stopped = false;
  const observer = new MutationObserver(() => {
    frame ??= requestAnimationFrame(() => {
      frame = null;
      run();
    });
  });
  const run = () => {
    const target = anchor.closest(NAV_SCROLL)?.parentElement ?? (document.body as Element);
    if (target !== watched) {
      observer.disconnect();
      watched = target;
      // Morphise marks the rail with attributes after Paseo renders, so attribute changes count as well as new nodes.
      observer.observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-morphise-rail", "data-testid"] });
    }
    if (stopped) return;
    const place = placeFor(anchor, body);
    if (place) {
      if (body.parentElement !== place.parent || place.parent.firstChild !== body) {
        const now = Date.now();
        moves = [...moves.filter((at) => now - at < 2_000), now];
        if (moves.length > 20) {
          stopped = true;
          observer.disconnect();
          return;
        }
        place.parent.insertBefore(body, place.parent.firstChild);
      }
      if (!body.hasAttribute(LIFTED)) body.setAttribute(LIFTED, "");
    } else if (body.parentElement !== anchor) {
      anchor.appendChild(body);
      body.removeAttribute(LIFTED);
    }
  };
  run();
  return () => {
    observer.disconnect();
    if (frame !== null) cancelAnimationFrame(frame);
    if (body.parentElement !== anchor) anchor.appendChild(body);
    body.removeAttribute(LIFTED);
  };
}
