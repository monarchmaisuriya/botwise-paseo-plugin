import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { Platform, View } from "react-native";

type Element = {
  parentElement: Element | null;
  nextSibling: Element | null;
  isConnected: boolean;
  style: Record<string, string>;
  getBoundingClientRect(): { left: number; top: number; bottom: number; width: number; height: number };
  appendChild(node: Element): void;
  insertBefore(node: Element, before: Element | null): void;
  contains(node: unknown): boolean;
  querySelectorAll(selector: string): ArrayLike<Element>;
  focus(): void;
};
type Event = { key?: string; target?: unknown; preventDefault(): void; stopPropagation(): void };
declare const document: { body: Element; activeElement: Element | null; addEventListener(name: string, handler: (event: Event) => void, capture: boolean): void; removeEventListener(name: string, handler: (event: Event) => void, capture: boolean): void };
declare const window: { innerWidth: number; innerHeight: number; addEventListener(name: string, handler: () => void): void; removeEventListener(name: string, handler: () => void): void };
declare const MutationObserver: new (callback: () => void) => { observe(target: unknown, options: { childList: boolean; subtree: boolean; attributes: boolean; attributeFilter: string[] }): void; disconnect(): void };

// Web-only sidebar rows live inside a clipped, relocated scroll area. Move the React-owned surface,
// not a copy, to window coordinates and restore its parent before React unmounts it.
export function RowMenu({ anchor, close, children, background, border }: { anchor: RefObject<View | null>; close(): void; children: ReactNode; background: string; border: string }) {
  const surface = useRef<View>(null);
  const latest = useRef(close);
  latest.current = close;
  useLayoutEffect(() => {
    if (Platform.OS !== "web" || !surface.current || !anchor.current) return;
    const menu = surface.current as unknown as Element, row = anchor.current as unknown as Element;
    const parent = menu.parentElement!, next = menu.nextSibling, previous = document.activeElement;
    // Stay inside the owning React root: delegated Pressable events stop working outside it.
    let root = row;
    while (root.parentElement && root.parentElement !== document.body) root = root.parentElement;
    root.appendChild(menu);
    const position = () => {
      if (!row.isConnected) { latest.current(); return; }
      const rect = row.getBoundingClientRect(), size = menu.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom - 12, above = rect.top - 12;
      const upward = below < 240 && above > below;
      const room = Math.max(0, upward ? above : below);
      menu.style.maxHeight = `${room}px`;
      menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - size.width - 8))}px`;
      menu.style.top = `${upward ? Math.max(8, rect.top - Math.min(size.height, room) - 4) : rect.bottom + 4}px`;
      menu.style.visibility = "visible";
    };
    position();
    const initial = row.getBoundingClientRect();
    const observer = new MutationObserver(() => {
      const current = row.getBoundingClientRect();
      if (!row.isConnected || current.width === 0 || current.height === 0 || current.top !== initial.top || current.left !== initial.left) latest.current();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "data-testid"] });
    const items = () => Array.from(menu.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"])'));
    items()[0]?.focus();
    const outside = (event: Event) => { if (!menu.contains(event.target)) { event.preventDefault(); event.stopPropagation(); latest.current(); } };
    const key = (event: Event) => {
      const choices = items(), current = choices.indexOf(document.activeElement!);
      if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); latest.current(); }
      else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key ?? "")) {
        event.preventDefault(); event.stopPropagation();
        const index = event.key === "Home" ? 0 : event.key === "End" ? choices.length - 1 : (current + (event.key === "ArrowUp" ? -1 : 1) + choices.length) % choices.length;
        choices[index]?.focus();
      }
    };
    const scroll = (event: Event) => { if (!menu.contains(event.target)) latest.current(); };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key, true);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", position);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", position);
      observer.disconnect();
      parent.insertBefore(menu, next?.parentElement === parent ? next : null);
      if (previous?.isConnected) previous.focus();
    };
  }, [anchor]);
  return <View ref={surface} testID="botwise-row-menu" style={{ position: "fixed" as "absolute", visibility: "hidden", zIndex: 1000, width: 260, maxWidth: "calc(100vw - 16px)", overflow: "auto", backgroundColor: background, borderColor: border, borderWidth: 1, borderRadius: 12, boxShadow: "0 8px 24px rgba(0,0,0,0.35)" } as never}>{children}</View>;
}
