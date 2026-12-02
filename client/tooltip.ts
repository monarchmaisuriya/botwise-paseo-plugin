import { useCallback, useRef } from "react";
import { Platform } from "react-native";

// Hover tooltips for Botwise's own buttons and rows. A multi-line label shows its first line in bold as a title., on web (the desktop app). One floating label at a time, placed
// above the target (below when there is no room) and kept inside the window. Touch screens and native get none: a tap
// would leave it up, and native has no hover. The plugin compiles without lib.dom, so the DOM is typed as far as used.
type Rect = { top: number; bottom: number; left: number; width: number; height: number };
type Target = {
  isConnected?: boolean;
  contains?(node: unknown): boolean;
  getBoundingClientRect(): Rect;
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};
type Tip = { textContent: string; style: Record<string, string>; remove(): void; getBoundingClientRect(): Rect; appendChild(node: Tip): void };
declare const document: { querySelector(selector: string): unknown; createElement(tag: "div"): Tip; body: { appendChild(node: Tip): void }; addEventListener(type: string, listener: (event: { target: unknown }) => void, capture: boolean): void; removeEventListener(type: string, listener: (event: { target: unknown }) => void, capture: boolean): void } | undefined;
declare const window: { innerWidth: number; matchMedia?(query: string): { matches: boolean } } | undefined;
declare function setTimeout(callback: () => void, ms: number): number;
declare function clearTimeout(handle: number): void;

export type TooltipColors = { background: string; foreground: string; border: string };

const GAP = 6;
const DELAY_MS = 350;
let tip: Tip | null = null;
let owner: Target | null = null;
let pending: number | null = null;

const canHover = () => typeof window !== "undefined" && !(window.matchMedia?.("(hover: none)").matches ?? false);

function moved(event: { target: unknown }) {
  if (!owner || owner.isConnected === false || !owner.contains?.(event.target)) hide();
}

export function hide() {
  if (pending !== null) clearTimeout(pending);
  pending = null;
  if (tip && typeof document !== "undefined") {
    document.removeEventListener("pointermove", moved, true);
    document.removeEventListener("scroll", hide as never, true);
  }
  tip?.remove();
  tip = null;
  owner = null;
}

// "outside": to the right of the sidebar column, so a large card never covers the rows and toolbar under the target.
export type TooltipSide = "above" | "right" | "outside";

function show(target: Target, label: string, colors: TooltipColors, side: TooltipSide) {
  if (typeof document === "undefined" || typeof window === "undefined") return;
  hide();
  const element = document.createElement("div");
  const [first, ...rest] = label.split("\n");
  if (rest.length) {
    const head = document.createElement("div");
    head.textContent = first;
    Object.assign(head.style, { fontWeight: "600", marginBottom: "3px" });
    const body = document.createElement("div");
    body.textContent = rest.join("\n");
    Object.assign(body.style, { opacity: "0.8" });
    element.appendChild(head);
    element.appendChild(body);
  } else element.textContent = label;
  Object.assign(element.style, {
    position: "fixed",
    zIndex: "2147483000",
    pointerEvents: "none",
    padding: "5px 9px",
    borderRadius: "8px",
    border: `1px solid ${colors.border}`,
    background: colors.background,
    color: colors.foreground,
    font: "12px/16px var(--paseo-ui-font, system-ui, sans-serif)",
    boxShadow: "0 6px 16px rgba(0, 0, 0, 0.25)",
    maxWidth: "300px",
    whiteSpace: "pre-line",
    overflowWrap: "anywhere",
  });
  document.body.appendChild(element);
  const anchor = target.getBoundingClientRect();
  const size = element.getBoundingClientRect();
  let top: number;
  let left: number;
  // The sidebar column: the header rows' parent. Looked up from the page, because Botwise moves its section out of them.
  const column = side === "outside" ? (document.querySelector('[data-testid="sidebar-nav-scroll"]') as { parentElement?: { getBoundingClientRect(): Rect } } | null)?.parentElement ?? null : null;
  const edge = column ? column.getBoundingClientRect().left + column.getBoundingClientRect().width : anchor.left + anchor.width;
  // Beside the target (menu items) or beside the sidebar (row cards); above when there is no room.
  if ((side === "right" || side === "outside") && edge + GAP + size.width <= window.innerWidth - 4) {
    top = anchor.top + anchor.height / 2 - size.height / 2;
    left = edge + GAP;
    top = Math.min(Math.max(4, top), (window as unknown as { innerHeight: number }).innerHeight - size.height - 4);
  } else {
    top = anchor.top - size.height - GAP >= 0 ? anchor.top - size.height - GAP : anchor.bottom + GAP;
    left = Math.min(Math.max(4, anchor.left + anchor.width / 2 - size.width / 2), window.innerWidth - size.width - 4);
  }
  element.style.top = `${Math.round(top)}px`;
  element.style.left = `${Math.round(left)}px`;
  tip = element;
  owner = target;
  document.addEventListener("pointermove", moved, true);
  document.addEventListener("scroll", hide as never, true);
}

// The ref to pass to a Pressable or View: stable across renders; the label and colours are read when the pointer
// arrives, so a changed label shows. No label means no tooltip.
export function useTooltip(label: string | undefined, colors: TooltipColors, side: TooltipSide = "above", delayMs = DELAY_MS) {
  const latest = useRef({ label, colors, side, delayMs });
  latest.current = { label, colors, side, delayMs };
  const cleanup = useRef<(() => void) | null>(null);
  return useCallback((element: unknown) => {
    cleanup.current?.();
    cleanup.current = null;
    if (!element || Platform.OS !== "web" || !canHover()) return;
    const target = element as Target;
    if (typeof target.addEventListener !== "function") return;
    const enter = () => {
      if (pending !== null) clearTimeout(pending);
      pending = setTimeout(() => {
        pending = null;
        const { label: text, colors: palette, side: where } = latest.current;
        if (text && target.isConnected !== false) show(target, text, palette, where);
      }, latest.current.delayMs);
    };
    const leave = () => {
      if (owner === target || pending !== null) hide();
    };
    target.addEventListener("mouseenter", enter);
    target.addEventListener("mouseleave", leave);
    target.addEventListener("mousedown", leave);
    target.addEventListener("focus", enter);
    target.addEventListener("blur", leave);
    cleanup.current = () => {
      target.removeEventListener("mouseenter", enter);
      target.removeEventListener("mouseleave", leave);
      target.removeEventListener("mousedown", leave);
      target.removeEventListener("focus", enter);
      target.removeEventListener("blur", leave);
      if (owner === target) hide();
    };
  }, []);
}
