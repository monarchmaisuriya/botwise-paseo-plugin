// DOM access stays here because the same client also runs without browser APIs on native.
type Element = {
  parentElement: Element | null;
  nextElementSibling: Element | null;
  closest(selector: string): Element | null;
  matches(selector: string): boolean;
  querySelector(selector: string): Element | null;
};
type Observer = { observe(target: unknown, options: { childList: boolean; subtree: boolean; attributes: boolean; attributeFilter: string[] }): void; disconnect(): void };
declare const document: { body: unknown } | undefined;
declare const MutationObserver: (new (callback: () => void) => Observer) | undefined;

const NAV = '[data-testid="sidebar-nav-scroll"]';
const VIEW = '[data-testid="plugin-sidebar-view"]';
const BOX = '[data-morphise-rail="box"]';
const NAV_MARKERS = '[data-morphise-nav-group], [data-morphise-nav-layout], [data-morphise-rail="nav"]';

export function isMorphiseSidebar(anchor: Element): boolean {
  const nav = anchor.closest(NAV);
  if (!nav) return false;
  let child = nav;
  let column = nav.parentElement;
  while (column && !column.querySelector('[data-testid="sidebar-footer"]') && !column.querySelector(VIEW) && !column.matches(BOX) && !child.nextElementSibling) {
    child = column;
    column = column.parentElement;
  }
  // Older desktop layouts put the header and separator in their own chrome wrapper.
  if (column && child.nextElementSibling?.matches('[data-testid="sidebar-nav-separator"]') && !child.nextElementSibling.nextElementSibling && column.parentElement?.querySelector('[data-testid="sidebar-footer"]')) column = column.parentElement;
  if (!column) return false;
  const view = column.querySelector(VIEW);
  return Boolean(view?.querySelector('[data-testid="morphise-sidebar-root"]') || column.matches(BOX) || nav.matches(NAV_MARKERS) || nav.querySelector(NAV_MARKERS));
}

export function observeSidebarEnvironment(anchorRef: unknown, onChange: (morphise: boolean) => void): (() => void) | undefined {
  if (!anchorRef || typeof document === "undefined" || typeof MutationObserver === "undefined") return undefined;
  const anchor = anchorRef as Element;
  const update = () => onChange(isMorphiseSidebar(anchor));
  const observer = new MutationObserver(update);
  // Keep observing across sidebar replacement, but resolve the mode only within this anchor's sidebar.
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-testid", "data-morphise-rail", "data-morphise-nav-group", "data-morphise-nav-layout"] });
  update();
  return () => observer.disconnect();
}
