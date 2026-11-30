import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useMemo } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { Conversation } from "../shared/bots";

type Theme = PluginScreenProps["theme"];

export function useStyles(theme: Theme, compact: boolean) {
  return useMemo(() => {
    const c = theme.colors;
    return {
      colors: c,
      screen: { flex: 1, backgroundColor: c.surface0 },
      content: { paddingHorizontal: compact ? 16 : 32, paddingTop: compact ? 16 : 28, paddingBottom: 48, gap: 28, maxWidth: 920, width: "100%" as const, alignSelf: "center" as const },
      stack: { gap: 12 },
      heading: { color: c.foreground, fontSize: compact ? 22 : 24, lineHeight: compact ? 28 : 30, fontWeight: "600" as const },
      section: { color: c.foreground, fontSize: 15, lineHeight: 20, fontWeight: "600" as const },
      title: { color: c.foreground, fontSize: 14, lineHeight: 20, fontWeight: "500" as const },
      body: { color: c.foreground, fontSize: 14, lineHeight: 20 },
      muted: { color: c.foregroundMuted, fontSize: 13, lineHeight: 18 },
      small: { color: c.foregroundMuted, fontSize: 12, lineHeight: 16 },
      danger: { color: c.statusDanger, fontSize: 13, lineHeight: 18 },
      warning: { color: c.statusWarning, fontSize: 13, lineHeight: 18 },
      // A raised surface for things the owner acts on (needs-you items, forms). Lists are not boxed.
      panel: { borderWidth: 1, borderColor: c.border, borderRadius: 10, padding: compact ? 14 : 16, gap: 10, backgroundColor: c.surface1 },
      list: { borderTopWidth: 1, borderColor: c.border },
      listRow: { borderBottomWidth: 1, borderColor: c.border, paddingVertical: 12, paddingHorizontal: 4, gap: 4 },
      row: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 8, alignItems: "center" as const },
      spread: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "center" as const, gap: 12 },
      input: { borderWidth: 1, borderColor: c.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, color: c.foreground, backgroundColor: c.surface0, fontSize: 14, lineHeight: 20 },
      editor: { borderWidth: 1, borderColor: c.border, borderRadius: 8, padding: 12, color: c.foreground, backgroundColor: c.surface0, fontSize: 13, lineHeight: 20, fontFamily: "monospace", minHeight: 260, textAlignVertical: "top" as const },
      code: { borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, color: c.foreground, backgroundColor: c.surface2, fontSize: 12, lineHeight: 18, fontFamily: "monospace" },
      chip: { borderWidth: 1, borderColor: c.border, borderRadius: 999, paddingHorizontal: 12, minHeight: 32, justifyContent: "center" as const },
      chipOn: { borderColor: c.accent, backgroundColor: c.accent },
      chipText: { color: c.foreground, fontSize: 13 },
      chipTextOn: { color: c.accentForeground, fontSize: 13, fontWeight: "500" as const },
      primary: { borderRadius: 8, paddingHorizontal: 14, minHeight: 36, justifyContent: "center" as const, alignItems: "center" as const, backgroundColor: c.accent },
      primaryText: { color: c.accentForeground, fontSize: 14, fontWeight: "600" as const },
      secondary: { borderRadius: 8, paddingHorizontal: 14, minHeight: 36, justifyContent: "center" as const, alignItems: "center" as const, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface2 },
      secondaryText: { color: c.foreground, fontSize: 14 },
      dangerButton: { borderRadius: 8, paddingHorizontal: 14, minHeight: 36, justifyContent: "center" as const, alignItems: "center" as const, borderWidth: 1, borderColor: c.statusDanger },
      dangerText: { color: c.statusDanger, fontSize: 14, fontWeight: "600" as const },
      quiet: { borderRadius: 8, paddingHorizontal: 8, minHeight: 36, justifyContent: "center" as const, alignItems: "center" as const },
      quietText: { color: c.foregroundMuted, fontSize: 14 },
      disabled: { opacity: 0.5 },
      badge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1, borderColor: c.border },
      badgeText: { color: c.foregroundMuted, fontSize: 12 },
      label: { color: c.foregroundMuted, fontSize: 12, lineHeight: 16, fontWeight: "600" as const },
    };
  }, [theme, compact]);
}
export type Styles = ReturnType<typeof useStyles>;

type ButtonKind = "primary" | "secondary" | "danger" | "quiet";
const BUTTON: Record<ButtonKind, { box: "primary" | "secondary" | "dangerButton" | "quiet"; text: "primaryText" | "secondaryText" | "dangerText" | "quietText" }> = {
  primary: { box: "primary", text: "primaryText" },
  secondary: { box: "secondary", text: "secondaryText" },
  danger: { box: "dangerButton", text: "dangerText" },
  quiet: { box: "quiet", text: "quietText" },
};

function hovered(state: object): boolean {
  return Boolean((state as { hovered?: boolean }).hovered);
}

export function Button({ label, onPress, styles, kind = "secondary", disabled = false, hint, icon }: { label: string; onPress(): void; styles: Styles; kind?: ButtonKind; disabled?: boolean; hint?: string; icon?: string }) {
  const look = BUTTON[kind];
  const textStyle = styles[look.text];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={(state) => [styles[look.box], hovered(state) && !disabled ? { opacity: 0.85 } : null, state.pressed ? { opacity: 0.7 } : null, disabled && styles.disabled]}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {icon ? <Icon name={icon} size={14} color={textStyle.color} /> : null}
        <Text style={textStyle}>{label}</Text>
      </View>
    </Pressable>
  );
}

export function Chip({ label, on, onPress, styles, disabled = false, role = "radio" }: { label: string; on: boolean; onPress(): void; styles: Styles; disabled?: boolean; role?: "radio" | "tab" }) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={role === "tab" ? { selected: on, disabled } : { checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.chip, on && styles.chipOn, disabled && styles.disabled]}
    >
      <Text style={on ? styles.chipTextOn : styles.chipText}>{label}</Text>
    </Pressable>
  );
}

export function Badge({ label, styles, tone }: { label: string; styles: Styles; tone?: string }) {
  return (
    <View style={[styles.badge, tone ? { borderColor: tone } : null]}>
      <Text style={[styles.badgeText, tone ? { color: tone } : null]}>{label}</Text>
    </View>
  );
}

export function Field({ label, children, styles, error, help }: { label: string; children: ReactNode; styles: Styles; error?: string | null; help?: string }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      {children}
      {help ? <Text style={styles.small}>{help}</Text> : null}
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

// Tabs are chips in a scrolling row, so five fit on a phone. The selected tab lives in the screen URL.
export function Tabs<Id extends string>({ tabs, value, onChange, styles }: { tabs: ReadonlyArray<{ id: Id; label: string; count?: number }>; value: Id; onChange(id: Id): void; styles: Styles }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
      {tabs.map((tab) => (
        <Chip key={tab.id} role="tab" label={tab.count ? `${tab.label} ${tab.count}` : tab.label} on={tab.id === value} styles={styles} onPress={() => onChange(tab.id)} />
      ))}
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
export function StatusText({ conversation, styles }: { conversation: Pick<Conversation, "status" | "needsYou">; styles: Styles }) {
  const c = styles.colors;
  const status = conversation.needsYou === "permission" ? { label: "Needs you", icon: "Hand" } : STATUS[conversation.status];
  const color = conversation.needsYou === "permission" ? c.statusWarning : conversation.status === "error" ? c.statusDanger : conversation.status === "running" ? c.accent : c.foregroundMuted;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Icon name={status.icon} size={12} color={color} />
      <Text style={[styles.small, { color }]}>{status.label}</Text>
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
