import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useMemo, useState } from "react";
import { Platform, Text, View } from "react-native";
import { controlGeometry } from "./control-policy";
import { fontScale } from "./font-scale";
import { TipPressable } from "./tip-pressable";
import type { TooltipColors } from "./tooltip";
import type { Conversation } from "../shared/bots";
import { StatusIndicator } from "./status-indicator";
import { conversationState, statusColor } from "./status-model";

type Theme = PluginScreenProps["theme"];

export function useStyles(theme: Theme, compact: boolean) {
  return useMemo(() => {
    const c = theme.colors;
    const font = fontScale(theme.fontSize);
    const touch = compact || Platform.OS !== "web";
    const { minHeight, paddingHorizontal, borderRadius } = controlGeometry(touch);
    const geometry = { minHeight, paddingHorizontal, borderRadius };
    return {
      colors: c,
      screen: { flex: 1, backgroundColor: c.surface0 },
      content: { paddingHorizontal: compact ? 16 : 24, paddingTop: compact ? 16 : 24, paddingBottom: 48, gap: 24, maxWidth: 768, width: "100%" as const, alignSelf: "center" as const },
      navigation: { paddingHorizontal: compact ? 16 : 24, paddingTop: 16, width: "100%" as const, maxWidth: 768, alignSelf: "center" as const, gap: 12 },
      stack: { gap: 12 },
      heading: { color: c.foreground, fontSize: font(18), lineHeight: font(24, "xl"), fontWeight: "500" as const },
      section: { color: c.foreground, fontSize: font(15), lineHeight: font(20, "lg"), fontWeight: "600" as const },
      title: { color: c.foreground, fontSize: font(14), lineHeight: font(20, "base"), fontWeight: "400" as const },
      body: { color: c.foreground, fontSize: font(14), lineHeight: font(20, "base") },
      muted: { color: c.foregroundMuted, fontSize: font(13), lineHeight: font(18, "base") },
      small: { color: c.foregroundMuted, fontSize: font(12), lineHeight: font(16, "sm") },
      danger: { color: c.statusDanger, fontSize: font(13), lineHeight: font(18, "base") },
      warning: { color: c.statusWarning, fontSize: font(13), lineHeight: font(18, "base") },
      // A raised surface for things the owner acts on (needs-you items, forms). Lists are not boxed.
      panel: { borderWidth: 1, borderColor: c.border, borderRadius: 10, padding: compact ? 14 : 16, gap: 10, backgroundColor: c.surface1 },
      list: { borderTopWidth: 1, borderColor: c.border },
      listRow: { borderBottomWidth: 1, borderColor: c.border, paddingVertical: 12, paddingHorizontal: 4, gap: 4 },
      row: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 8, alignItems: "center" as const },
      spread: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "center" as const, gap: 12 },
      input: { borderWidth: 1, borderColor: c.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: (geometry.minHeight - 22) / 2, minHeight: geometry.minHeight, color: c.foreground, backgroundColor: c.surface0, fontSize: font(14), lineHeight: font(20, "base") },
      editor: { borderWidth: 1, borderColor: c.border, borderRadius: 8, padding: 12, color: c.foreground, backgroundColor: c.surface0, fontSize: font(13, "code"), lineHeight: font(20, "code"), fontFamily: "monospace", minHeight: 260, textAlignVertical: "top" as const },
      code: { borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, color: c.foreground, backgroundColor: c.surface2, fontSize: font(12, "code"), lineHeight: font(18, "code"), fontFamily: "monospace" },
      chip: { borderWidth: 1, borderColor: c.border, borderRadius: 999, paddingHorizontal: 12, minHeight: geometry.minHeight, justifyContent: "center" as const },
      chipOn: { borderColor: c.border, backgroundColor: c.surface2 },
      chipText: { color: c.foreground, fontSize: font(13) },
      chipTextOn: { color: c.foreground, fontSize: font(13), fontWeight: "500" as const },
      primary: { ...geometry, borderWidth: 1, borderColor: c.accent, alignSelf: "flex-start" as const, flexShrink: 1, justifyContent: "center" as const, alignItems: "center" as const, backgroundColor: c.accent },
      primaryText: { color: c.accentForeground, fontSize: font(14), fontWeight: "500" as const },
      secondary: { ...geometry, alignSelf: "flex-start" as const, flexShrink: 1, justifyContent: "center" as const, alignItems: "center" as const, borderWidth: 1, borderColor: c.surface2, backgroundColor: c.surface2 },
      secondaryText: { color: c.foreground, fontSize: font(14), fontWeight: "500" as const },
      dangerButton: { ...geometry, alignSelf: "flex-start" as const, flexShrink: 1, justifyContent: "center" as const, alignItems: "center" as const, borderWidth: 1, borderColor: c.statusDanger },
      dangerText: { color: c.statusDanger, fontSize: font(14), fontWeight: "500" as const },
      quiet: { ...geometry, borderWidth: 1, borderColor: "transparent", alignSelf: "flex-start" as const, flexShrink: 1, justifyContent: "center" as const, alignItems: "center" as const },
      quietText: { color: c.foregroundMuted, fontSize: font(14), fontWeight: "500" as const },
      disabled: { opacity: 0.5 },
      badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface2, alignSelf: "flex-start" as const },
      badgeText: { color: c.foregroundMuted, fontSize: font(12) },
      label: { color: c.foregroundMuted, fontSize: font(12), lineHeight: font(16, "sm"), fontWeight: "600" as const },
      groupTitle: { color: c.foreground, fontSize: font(13), lineHeight: font(18, "base"), fontWeight: "600" as const },
      number: { color: c.foregroundMuted, fontWeight: "400" as const },
      link: { color: c.accent, fontSize: font(13), lineHeight: font(18, "base") },
      itemRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, minHeight: compact ? 48 : 40, paddingVertical: 6, paddingHorizontal: 6, borderRadius: 8 },
      moreRow: { minHeight: compact ? 40 : 32, justifyContent: "center" as const, paddingLeft: 30, borderRadius: 8 },
      banner: { borderRadius: 10, padding: 12, backgroundColor: c.surface1, borderWidth: 1, borderColor: c.border },
      emptyState: { alignItems: "center" as const, gap: 10, paddingVertical: 36, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, borderStyle: "dashed" as const, borderColor: c.border },
      optionButton: { borderWidth: 1, borderColor: c.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, minHeight: 36, justifyContent: "center" as const, backgroundColor: c.surface1, gap: 2 },
      recommended: { borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, backgroundColor: c.accent },
      recommendedText: { color: c.accentForeground, fontSize: font(11), fontWeight: "600" as const },
      statusPill: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6, borderWidth: 1, borderColor: c.border, borderRadius: 999, paddingHorizontal: 10, minHeight: compact ? 40 : 30 },
      fields: { gap: 8, borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.border, paddingVertical: 10 },
      fieldRow: { flexDirection: "row" as const, gap: 12, alignItems: "flex-start" as const },
      fieldLabel: { color: c.foregroundMuted, fontSize: font(13), lineHeight: font(20, "base"), width: 96 },
      chipLink: { flexDirection: "row" as const, alignItems: "center" as const, gap: 4, borderWidth: 1, borderColor: c.border, borderRadius: 999, paddingHorizontal: 8, minHeight: compact ? 36 : 28, maxWidth: 260 },
      markdown: { borderRadius: 8 },
      activityRow: { flexDirection: "row" as const, gap: 10, paddingVertical: 6 },
      activityDot: { width: 6, height: 6, borderRadius: 999, backgroundColor: c.border, marginTop: 7 },
      tabBar: { flexDirection: "row" as const, gap: 2, padding: 2, borderRadius: 999, backgroundColor: c.surface1, alignSelf: "flex-start" as const },
      tab: { paddingHorizontal: 12, minHeight: geometry.minHeight - 4, borderRadius: 999, justifyContent: "center" as const, flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
      tabOn: { backgroundColor: c.surface2 },
      tabText: { color: c.foregroundMuted, fontSize: font(14) },
      tabTextOn: { color: c.foreground, fontSize: font(14), fontWeight: "600" as const },
      countBadge: { minWidth: 18, height: 18, borderRadius: 999, paddingHorizontal: 5, alignItems: "center" as const, justifyContent: "center" as const, backgroundColor: c.statusWarning },
      countBadgeText: { color: c.surface0, fontSize: font(11), fontWeight: "700" as const },
      card: { borderWidth: 1, borderColor: c.border, borderRadius: 12, padding: 14, gap: 8, backgroundColor: c.surface1 },
      // A card the owner presses: a slightly stronger border and fill on hover, a ring on focus.
      cardHover: { borderColor: c.foregroundMuted, backgroundColor: c.surface2 },
      // Page navigation: one row of icon tabs on a hairline, the current one underlined in the accent.
      navBar: { flexDirection: "row" as const, gap: compact ? 2 : 4, borderBottomWidth: 1, borderColor: c.border },
      navTab: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6, paddingHorizontal: compact ? 10 : 12, minHeight: touch ? 44 : 38, borderBottomWidth: 2, borderColor: "transparent", marginBottom: -1 },
      navTabOn: { borderColor: c.accent },
      stat: { flexGrow: 1, flexBasis: (compact ? "45%" : 0) as `${number}%` | number, minWidth: compact ? 0 : 110, borderWidth: 1, borderColor: c.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, gap: 2, backgroundColor: c.surface1 },
      statValue: { color: c.foreground, fontSize: font(20), lineHeight: font(26, "xl"), fontWeight: "600" as const, fontVariant: ["tabular-nums" as const] },
      skeleton: { backgroundColor: c.surface2, borderRadius: 8 },
      pill: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6, alignSelf: "flex-start" as const, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: c.surface2 },
      pillText: { color: c.foreground, fontSize: font(12), fontWeight: "500" as const },
      // The hover fill every pressable row and link on a screen uses.
      hover: { backgroundColor: c.surface2 },
      focus: { borderColor: c.accent, outlineColor: c.accent, outlineWidth: 2, outlineOffset: 1, outlineStyle: "solid" as const },
      font,
      touch,
      compact,
    };
  }, [theme, compact]);
}
export type Styles = ReturnType<typeof useStyles>;

// Open state is the Disclosure's own unless `open` is passed; `forceOpen` opens it without taking the owner's choice away.
export function Disclosure({ title, summary, children, styles, initiallyOpen = false, forceOpen = false }: { title: string; summary?: string; children: ReactNode; styles: Styles; initiallyOpen?: boolean; forceOpen?: boolean }) {
  const [chosen, setOpen] = useState(initiallyOpen);
  const open = chosen || forceOpen;
  return <View style={{ borderTopWidth: 1, borderColor: styles.colors.border }}>
    <Tip styles={styles} accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded: open }} tooltip={`${open ? "Collapse" : "Expand"} ${title.toLowerCase()}`} onPress={() => setOpen(!open)} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: styles.touch ? 56 : 48, paddingVertical: 12, paddingHorizontal: 4, borderRadius: 6 }}>
      <View style={{ flex: 1, gap: 3 }}><Text style={styles.section}>{title}</Text>{summary ? <Text style={styles.small} numberOfLines={2}>{summary}</Text> : null}</View>
      <FixedIcon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={styles.colors.foregroundMuted} />
    </Tip>
    <View style={open ? { paddingTop: 4, paddingBottom: 20, gap: 16 } : { display: "none" }}>{children}</View>
  </View>;
}

type ButtonKind = "primary" | "secondary" | "danger" | "quiet";
const BUTTON: Record<ButtonKind, { box: "primary" | "secondary" | "dangerButton" | "quiet"; text: "primaryText" | "secondaryText" | "dangerText" | "quietText" }> = {
  primary: { box: "primary", text: "primaryText" },
  secondary: { box: "secondary", text: "secondaryText" },
  danger: { box: "dangerButton", text: "dangerText" },
  quiet: { box: "quiet", text: "quietText" },
};

export function hovered(state: object): boolean {
  return Boolean((state as { hovered?: boolean }).hovered);
}

export function tipColors(styles: Styles): TooltipColors {
  return { background: styles.colors.surface1, foreground: styles.colors.foreground, border: styles.colors.border };
}

// An icon in a fixed box that never shrinks, so long text beside it cannot squeeze it smaller.
export function FixedIcon({ name, size, color }: { name: string; size: number; color: string }) {
  return (
    <View style={{ width: size, height: size, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
      <Icon name={name} size={size} color={color} />
    </View>
  );
}

// A Pressable with a hover tooltip (defaulting to its accessibility label) and the screens' hover fill.
export function Tip({ styles, tooltip, style, hoverFill = true, ...props }: Omit<React.ComponentProps<typeof TipPressable>, "tipColors" | "style"> & { styles: Styles; tooltip?: string; hoverFill?: boolean; style?: object | ((state: { pressed: boolean; hovered?: boolean }) => object) }) {
  return (
    <TipPressable
      {...props}
      tooltip={tooltip}
      tipColors={tipColors(styles)}
      style={(state) => [typeof style === "function" ? style(state as never) : style, hoverFill && hovered(state) && !props.disabled ? styles.hover : null, state.pressed ? { opacity: 0.75 } : null, props.disabled ? styles.disabled : null] as never}
    />
  );
}

// `hint` is spoken and shown as the tooltip (say why a button is disabled there); `tooltip` overrides what hovering shows.
export function Button({ label, onPress, styles, kind = "secondary", disabled = false, hint, tooltip, icon, size = "normal" }: { label: string; onPress(): void; styles: Styles; kind?: ButtonKind; disabled?: boolean; hint?: string; tooltip?: string; icon?: string; size?: "normal" | "small" }) {
  const [focused, setFocused] = useState(false);
  const [hover, setHover] = useState(false);
  const look = BUTTON[kind];
  const textStyle = styles[look.text];
  const geometry = controlGeometry(styles.touch, size === "small");
  return (
    <TipPressable
      tooltip={tooltip ?? hint ?? label}
      tipColors={tipColors(styles)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      onPress={onPress}
      style={(state) => [styles[look.box], { minHeight: geometry.minHeight, paddingHorizontal: geometry.paddingHorizontal }, hover && !disabled && kind === "quiet" ? styles.hover : null, focused && !disabled ? styles.focus : null, state.pressed ? { opacity: 0.85 } : null, disabled && styles.disabled]}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
        {icon ? <FixedIcon name={icon} size={geometry.iconSize} color={kind === "quiet" && hover ? styles.colors.foreground : textStyle.color} /> : null}
        <Text style={[textStyle, { fontSize: styles.font(geometry.fontSize), flexShrink: 1 }, kind === "quiet" && hover ? { color: styles.colors.foreground } : null]} numberOfLines={2}>
          {label}
        </Text>
      </View>
    </TipPressable>
  );
}

export function Chip({ label, on, onPress, styles, disabled = false, role = "radio", tooltip }: { label: string; on: boolean; onPress(): void; styles: Styles; disabled?: boolean; role?: "radio" | "tab"; tooltip?: string }) {
  const [focused, setFocused] = useState(false);
  return (
    <TipPressable
      tooltip={tooltip ?? label}
      tipColors={tipColors(styles)}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={role === "tab" ? { selected: on, disabled } : { checked: on, disabled }}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
      style={(state) => [styles.chip, on ? styles.chipOn : hovered(state) && !disabled ? styles.hover : null, focused && !disabled ? styles.focus : null, disabled && styles.disabled]}
    >
      <Text style={on ? styles.chipTextOn : styles.chipText}>{label}</Text>
    </TipPressable>
  );
}

export function Badge({ label, styles, tone }: { label: string; styles: Styles; tone?: string }) {
  return (
    <View style={[styles.badge, tone ? { borderColor: tone } : null]}>
      <Text style={[styles.badgeText, tone ? { color: tone } : null]}>{label}</Text>
    </View>
  );
}

// help is one sentence; details, when given, is the rest, shown under it.
export function Field({ label, children, styles, error, help, details }: { label: string; children: ReactNode; styles: Styles; error?: string | null; help?: string; details?: string }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      {children}
      {help ? <Text style={styles.small}>{help}</Text> : null}
      {details ? <Text style={styles.small}>Details: {details}</Text> : null}
      {error ? <Text style={styles.danger}>{error}</Text> : null}
    </View>
  );
}

// A section heading with an optional count and one trailing action.
export function Section({ title, count, action, styles, children, live }: { title: string; count?: number; action?: ReactNode; styles: Styles; children: ReactNode; live?: boolean }) {
  return (
    <View style={styles.stack}>
      <View style={styles.spread}>
        <View style={[styles.row, { flexShrink: 1 }]}>
          <Text accessibilityRole="header" style={styles.section} accessibilityLiveRegion={live ? "polite" : undefined}>
            {title}
            {count !== undefined ? <Text style={styles.muted}>{`  ${count}`}</Text> : null}
          </Text>
        </View>
        {action}
      </View>
      {children}
    </View>
  );
}

// Underlined tabs in a scrolling row (Home / Chats / Connectors / Settings). The selected tab lives in the
// screen URL.
// The page's main navigation: icons and labels, the current tab underlined, a count badge where something needs the owner.
export function NavTabs<Id extends string>({ tabs, value, onChange, styles }: { tabs: ReadonlyArray<{ id: Id; label: string; icon: string; count?: number }>; value: Id; onChange(id: Id): void; styles: Styles }) {
  const [focused, setFocused] = useState<Id | null>(null);
  const c = styles.colors;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" style={{ flexGrow: 0 }} contentContainerStyle={styles.navBar}>
      {tabs.map((tab) => {
        const on = tab.id === value;
        return (
          <TipPressable key={tab.id} tipColors={tipColors(styles)} tooltip={tab.count ? `${tab.label} · ${tab.count} need${tab.count === 1 ? "s" : ""} you` : tab.label} accessibilityRole="tab" accessibilityState={{ selected: on }} aria-selected={on} accessibilityLabel={tab.count ? `${tab.label}, ${tab.count} need you` : tab.label} onFocus={() => setFocused(tab.id)} onBlur={() => setFocused(null)} onPress={() => onChange(tab.id)} style={(state) => [styles.navTab, on && styles.navTabOn, !on && hovered(state) ? { borderColor: c.border } : null, focused === tab.id ? styles.focus : null]}>
            <FixedIcon name={tab.icon} size={15} color={on ? c.foreground : c.foregroundMuted} />
            <Text style={on ? styles.tabTextOn : styles.tabText}>{tab.label}</Text>
            {tab.count ? (
              <View style={styles.countBadge}>
                <Text style={styles.countBadgeText}>{tab.count}</Text>
              </View>
            ) : null}
          </TipPressable>
        );
      })}
    </ScrollView>
  );
}

// One number with its label, for at-a-glance rows. tone colours the number when it needs attention.
export function StatTile({ label, value, styles, tone, hint, onPress }: { label: string; value: string; styles: Styles; tone?: string; hint?: string; onPress?(): void }) {
  const body = (
    <>
      <Text style={[styles.statValue, tone ? { color: tone } : null]} numberOfLines={1}>{value}</Text>
      <Text style={styles.small} numberOfLines={1}>{label}</Text>
    </>
  );
  if (!onPress) return <View style={styles.stat} accessibilityLabel={`${label}: ${value}`}>{body}</View>;
  return <Tip styles={styles} tooltip={hint ?? label} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} onPress={onPress} style={(state) => [styles.stat, hovered(state) ? styles.cardHover : null]}>{body}</Tip>;
}

// Grey blocks the shape of what is loading, so the page does not jump when it arrives.
export function Skeleton({ styles, lines = 3, height = 14 }: { styles: Styles; lines?: number; height?: number }) {
  return (
    <View style={{ gap: 10 }} accessibilityLabel="Loading" accessibilityLiveRegion="polite">
      {Array.from({ length: lines }, (_, index) => <View key={index} style={[styles.skeleton, { height, width: index === lines - 1 ? "60%" : "100%" }]} />)}
    </View>
  );
}

// A section's title with an optional count and a trailing action.
export function SectionHeader({ title, count, action, styles, icon }: { title: string; count?: number; action?: ReactNode; styles: Styles; icon?: string }) {
  return (
    <View style={[styles.spread, { flexWrap: "wrap" }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 }}>
        {icon ? <FixedIcon name={icon} size={15} color={styles.colors.foregroundMuted} /> : null}
        <Text accessibilityRole="header" style={styles.section}>{title}</Text>
        {count !== undefined ? <Text style={styles.small}>{count}</Text> : null}
      </View>
      {action}
    </View>
  );
}

export function Tabs<Id extends string>({ tabs, value, onChange, styles }: { tabs: ReadonlyArray<{ id: Id; label: string; count?: number }>; value: Id; onChange(id: Id): void; styles: Styles }) {
  const [focused, setFocused] = useState<Id | null>(null);
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" style={{ flexGrow: 0 }} contentContainerStyle={styles.tabBar}>
      {tabs.map((tab) => {
        const on = tab.id === value;
        return (
          <TipPressable key={tab.id} tipColors={tipColors(styles)} tooltip={tab.count ? `${tab.label} · ${tab.count} need${tab.count === 1 ? "s" : ""} you` : tab.label} accessibilityRole="tab" accessibilityState={{ selected: on }} aria-selected={on} accessibilityLabel={tab.count ? `${tab.label}, ${tab.count} need you` : tab.label} onFocus={() => setFocused(tab.id)} onBlur={() => setFocused(null)} onPress={() => onChange(tab.id)} style={(state) => [styles.tab, on && styles.tabOn, !on && hovered(state) ? styles.hover : null, focused === tab.id ? styles.focus : null]}>
            <Text style={on ? styles.tabTextOn : styles.tabText}>{tab.label}</Text>
            {tab.count ? (
              <View style={styles.countBadge}>
                <Text style={styles.countBadgeText}>{tab.count}</Text>
              </View>
            ) : null}
          </TipPressable>
        );
      })}
    </ScrollView>
  );
}

const STATUS: Record<Conversation["status"], { label: string; icon: string }> = {
  initializing: { label: "Starting", icon: "Loader" },
  idle: { label: "Idle", icon: "Circle" },
  running: { label: "Working", icon: "Activity" },
  error: { label: "Error", icon: "CircleAlert" },
  closed: { label: "Closed", icon: "CircleOff" },
};

// Status is always an icon and a word, never colour alone.
export function StatusText({ conversation, styles }: { conversation: Pick<Conversation, "status" | "needsYou" | "requiresAttention" | "attentionReason" | "waitingOn">; styles: Styles }) {
  const c = styles.colors;
  const state = conversationState(conversation.status, conversation.needsYou, conversation.requiresAttention, conversation.attentionReason, conversation.waitingOn);
  const label = { loading: "Starting", running: "Working", waiting: "Waiting", needs_input: "Needs input", failed: "Failed", attention: "Unread result", done: "Idle / Done" }[state];
  const color = statusColor(c, state);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <StatusIndicator state={state} colors={c} size={12} label={label} />
      <Text style={[styles.small, { color }]}>{label}</Text>
    </View>
  );
}

export function relativeTime(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const minutes = Math.round((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(then).toLocaleDateString();
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
