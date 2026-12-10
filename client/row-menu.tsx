import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { Platform, View } from "react-native";
import { observePage, webDocument, webWindow } from "./web";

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

// Web-only sidebar rows live inside a clipped, relocated scroll area. Move the React-owned surface,
// not a copy, to window coordinates and restore its parent before React unmounts it.
export function RowMenu({ anchor, close, children, background, border }: { anchor: RefObject<View | null>; close(): void; children: ReactNode; background: string; border: string }) {
  const surface = useRef<View>(null);
  const latest = useRef(close);
  latest.current = close;
  useLayoutEffect(() => {
    const doc = webDocument(), page = webWindow();
    if (Platform.OS !== "web" || !surface.current || !anchor.current || !doc || !page) return;
    const menu = surface.current as unknown as Element, row = anchor.current as unknown as Element;
    const parent = menu.parentElement!, next = menu.nextSibling, previous = doc.activeElement as Element | null;
    // Stay inside the owning React root: delegated Pressable events stop working outside it.
    let root = row;
    while (root.parentElement && root.parentElement !== doc.body) root = root.parentElement;
    root.appendChild(menu);
    const position = () => {
      if (!row.isConnected) { latest.current(); return; }
      const rect = row.getBoundingClientRect(), size = menu.getBoundingClientRect();
      const below = page.innerHeight - rect.bottom - 12, above = rect.top - 12;
      const upward = below < 240 && above > below;
      const room = Math.max(0, upward ? above : below);
      menu.style.maxHeight = `${room}px`;
      menu.style.left = `${Math.max(8, Math.min(rect.left, page.innerWidth - size.width - 8))}px`;
      menu.style.top = `${upward ? Math.max(8, rect.top - Math.min(size.height, room) - 4) : rect.bottom + 4}px`;
      menu.style.visibility = "visible";
    };
    position();
    const initial = row.getBoundingClientRect();
    const stopObserving = observePage(() => {
      const current = row.getBoundingClientRect();
      if (!row.isConnected || current.width === 0 || current.height === 0 || current.top !== initial.top || current.left !== initial.left) latest.current();
    }, ["style", "data-testid"]);
    const items = () => Array.from(menu.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"])'));
    items()[0]?.focus();
    const outside = (event: Event) => { if (!menu.contains(event.target)) { event.preventDefault(); event.stopPropagation(); latest.current(); } };
    const key = (event: Event) => {
      const choices = items(), current = choices.indexOf(doc.activeElement as Element);
      if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); latest.current(); }
      else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key ?? "")) {
        event.preventDefault(); event.stopPropagation();
        const index = event.key === "Home" ? 0 : event.key === "End" ? choices.length - 1 : (current + (event.key === "ArrowUp" ? -1 : 1) + choices.length) % choices.length;
        choices[index]?.focus();
      }
    };
    const scroll = (event: Event) => { if (!menu.contains(event.target)) latest.current(); };
    doc.addEventListener("pointerdown", outside, true);
    doc.addEventListener("keydown", key, true);
    doc.addEventListener("scroll", scroll, true);
    page.addEventListener("resize", position);
    return () => {
      doc.removeEventListener("pointerdown", outside, true);
      doc.removeEventListener("keydown", key, true);
      doc.removeEventListener("scroll", scroll, true);
      page.removeEventListener("resize", position);
      stopObserving?.();
      parent.insertBefore(menu, next?.parentElement === parent ? next : null);
      if (previous?.isConnected) previous.focus();
    };
  }, [anchor]);
  return <View ref={surface} testID="botwise-row-menu" style={{ position: "fixed" as "absolute", visibility: "hidden", zIndex: 1000, width: 260, maxWidth: "calc(100vw - 16px)", overflow: "auto", backgroundColor: background, borderColor: border, borderWidth: 1, borderRadius: 12, boxShadow: "0 8px 24px rgba(0,0,0,0.35)" } as never}>{children}</View>;
}
