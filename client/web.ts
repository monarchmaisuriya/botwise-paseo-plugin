// The only module that reads browser globals. The same client runs on React Native, where none exist, so each
// accessor returns null there. The plugin compiles without lib.dom: the globals are typed as far as Botwise uses
// them, and nodes stay unknown for each caller to type the parts it touches.
export type PageEvent = { key?: string; target: unknown; preventDefault(): void; stopPropagation(): void };
export type WebDocument = {
  body: unknown;
  activeElement: unknown;
  createElement(tag: "div"): unknown;
  querySelector(selector: string): unknown;
  addEventListener(type: string, listener: (event: PageEvent) => void, capture: boolean): void;
  removeEventListener(type: string, listener: (event: PageEvent) => void, capture: boolean): void;
};
export type WebWindow = {
  innerWidth: number;
  innerHeight: number;
  matchMedia?(query: string): { matches: boolean };
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};
type Observer = { observe(target: unknown, options: { childList: boolean; subtree: boolean; attributes: boolean; attributeFilter: string[] }): void; disconnect(): void };
declare const document: WebDocument | undefined;
declare const window: WebWindow | undefined;
declare const MutationObserver: (new (callback: () => void) => Observer) | undefined;
declare const requestAnimationFrame: ((callback: () => void) => number) | undefined;
declare const cancelAnimationFrame: ((handle: number) => void) | undefined;

export const webDocument = (): WebDocument | null => (typeof document === "undefined" ? null : document);
export const webWindow = (): WebWindow | null => (typeof window === "undefined" ? null : window);
export const canObservePage = (): boolean => typeof document !== "undefined" && typeof MutationObserver !== "undefined";
export const canAnimate = (): boolean => typeof requestAnimationFrame !== "undefined";
export const nextFrame = (callback: () => void): number => requestAnimationFrame!(callback);
export const cancelFrame = (handle: number): void => cancelAnimationFrame!(handle);

// Watches the whole page, so a sidebar Paseo replaces is still seen. Null where there is no page to watch.
export function observePage(onChange: () => void, attributeFilter: string[]): (() => void) | null {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return null;
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter });
  return () => observer.disconnect();
}
