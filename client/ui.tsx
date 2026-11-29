import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { type ReactNode, useMemo } from "react";
import { Pressable, Text, View } from "react-native";

type Theme = PluginScreenProps["theme"];

export function useStyles(theme: Theme, compact: boolean) {
  return useMemo(
    () => ({
      screen: { flex: 1, backgroundColor: theme.colors.surface0 },
      content: { padding: compact ? 16 : 24, gap: 16, maxWidth: 880, width: "100%" as const, alignSelf: "center" as const },
      heading: { color: theme.colors.foreground, fontSize: compact ? 20 : 22, fontWeight: "600" as const },
      section: { color: theme.colors.foreground, fontSize: 15, fontWeight: "600" as const },
      body: { color: theme.colors.foreground, fontSize: 14, lineHeight: 20 },
      muted: { color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 },
      danger: { color: theme.colors.statusDanger, fontSize: 13, lineHeight: 18 },
      warning: { color: theme.colors.statusWarning, fontSize: 13 },
      card: { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, padding: 14, gap: 8, backgroundColor: theme.colors.surface1 },
      row: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 8, alignItems: "center" as const },
      spread: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "center" as const, gap: 8 },
      input: { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, padding: 10, color: theme.colors.foreground, backgroundColor: theme.colors.surface0, fontSize: 14 },
      editor: { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, padding: 10, color: theme.colors.foreground, backgroundColor: theme.colors.surface0, fontSize: 13, minHeight: 180, textAlignVertical: "top" as const },
      code: { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, padding: 10, color: theme.colors.foreground, backgroundColor: theme.colors.surface0, fontSize: 12, fontFamily: "monospace" },
      chip: { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 999, paddingHorizontal: 12, minHeight: 36, justifyContent: "center" as const },
      chipOn: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accent },
      chipText: { color: theme.colors.foreground, fontSize: 13 },
      chipTextOn: { color: theme.colors.accentForeground, fontSize: 13 },
      primary: { borderRadius: 8, paddingHorizontal: 14, minHeight: 36, justifyContent: "center" as const, backgroundColor: theme.colors.accent },
      primaryText: { color: theme.colors.accentForeground, fontSize: 14, fontWeight: "600" as const },
      secondary: { borderRadius: 8, paddingHorizontal: 14, minHeight: 36, justifyContent: "center" as const, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface2 },
      secondaryText: { color: theme.colors.foreground, fontSize: 14 },
      disabled: { opacity: 0.5 },
      badge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1, borderColor: theme.colors.border },
      badgeText: { color: theme.colors.foregroundMuted, fontSize: 12 },
      label: { color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" as const },
    }),
    [theme, compact],
  );
}
export type Styles = ReturnType<typeof useStyles>;

export function Button({ label, onPress, styles, kind = "secondary", disabled = false, hint }: { label: string; onPress(): void; styles: Styles; kind?: "primary" | "secondary"; disabled?: boolean; hint?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[kind === "primary" ? styles.primary : styles.secondary, disabled && styles.disabled]}
    >
      <Text style={kind === "primary" ? styles.primaryText : styles.secondaryText}>{label}</Text>
    </Pressable>
  );
}

export function Chip({ label, on, onPress, styles, disabled = false }: { label: string; on: boolean; onPress(): void; styles: Styles; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: on, disabled }} disabled={disabled} onPress={onPress} style={[styles.chip, on && styles.chipOn, disabled && styles.disabled]}>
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

export function Field({ label, children, styles, error }: { label: string; children: ReactNode; styles: Styles; error?: string | null }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      {children}
      {error ? <Text style={styles.danger}>{error}</Text> : null}
    </View>
  );
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
