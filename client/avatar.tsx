import { Icon } from "@getpaseo/plugin/client/ui";
import { Platform, View } from "react-native";
import { AVATAR_COLORS, type BotAvatar as BotAvatarValue, DEFAULT_AVATAR_COLOR, DEFAULT_MASCOT, MASCOTS } from "../shared/bots";
import type { ItemStatus } from "../shared/items";
import { type BotTemplate, TEMPLATES } from "../shared/templates";
import { AVATAR_SVGS } from "./avatars";
import { type Styles, Tip } from "./ui";
import { StatusIndicator } from "./status-indicator";
import { hasStatusMark, itemState, type StatusState } from "./status-model";
import { monochromeColor, monochromeSvg } from "./monochrome";

// A bot's picture: one of Botwise's robot faces on a tile of the bot's color, with a status spinner badge when its state has a mark.
export function BotAvatar({ avatar, size, dot, state, styles, monochrome = false }: { avatar: BotAvatarValue | null | undefined; size: number; dot?: "needs" | "working" | null; state?: StatusState; styles: Styles; monochrome?: boolean }) {
  const mascot = avatar?.mascot ?? DEFAULT_MASCOT;
  const c = styles.colors;
  const badge = state ?? (dot ? (dot === "needs" ? "needs_input" : "running") : null);
  const color = avatar?.color ?? DEFAULT_AVATAR_COLOR;
  const svg = AVATAR_SVGS[mascot] ?? AVATAR_SVGS[DEFAULT_MASCOT];
  const tile = monochrome ? monochromeColor(color) : color;
  // A flush disc fits a 24 px picture's corner; on larger, rounder pictures it moves in along the diagonal so it stays
  // on the corner's curve instead of poking past it.
  const radius = Math.round(size * 0.28), disc = (size < 24 ? 7 : 8) + 4;
  const inset = Math.max(0, Math.round((radius - disc / 2) * (1 - Math.SQRT1_2)));
  return (
    <View style={{ width: size, height: size }} accessible={false}>
      <View style={{ width: size, height: size, borderRadius: radius, backgroundColor: tile, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
        <Icon icon={{ svg: monochrome ? monochromeSvg(svg) : svg }} size={Math.round(size * 0.92)} color={monochrome ? monochromeColor(c.foreground) : c.foreground} />
      </View>
      {/* Morphise's source-tile corner: the spinner (7 px on a picture under 24 px, else 8) in a 2 px disc, on the
          picture's lower-right corner. The disc is the surface behind the picture, so the spinner reads as cut out of it
          and keeps its contrast on light pictures, as it does on Morphise's dark tile. */}
      {badge && hasStatusMark(badge) ? <View style={{ position: "absolute", right: inset, bottom: inset, padding: 2, borderRadius: 999, backgroundColor: sidebarSurface(c.surface0) }}><StatusIndicator state={badge} colors={c} size={size < 24 ? 7 : 8} /></View> : null}
    </View>
  );
}

// The sidebar's own surface on web, which Paseo exposes as a CSS variable and can differ from surface0, as Morphise's
// corner discs use; native has no CSS variables, so surface0 there.
function sidebarSurface(surface0: string): string {
  return Platform.OS === "web" ? `var(--colors-surface-sidebar, ${surface0})` : surface0;
}

// The light colors (skipping white) cycle through the templates, so each has a tile of its own.
const TEMPLATE_COLORS = AVATAR_COLORS.filter((color) => color !== "#ffffff").slice(0, 8);

export function templateAvatar(template: BotTemplate): BotAvatarValue {
  return { mascot: template.mascot as BotAvatarValue["mascot"], color: TEMPLATE_COLORS[Math.max(0, TEMPLATES.indexOf(template)) % TEMPLATE_COLORS.length] };
}

// Spoken and hovered names for the colours, in the order of AVATAR_COLORS.
export const COLOR_NAMES = ["Sky", "White", "Lavender", "Pink", "Peach", "Butter", "Sage", "Mint", "Slate", "Charcoal", "Ink"];
const colorName = (color: string) => COLOR_NAMES[(AVATAR_COLORS as readonly string[]).indexOf(color)] ?? color;
const mascotName = (mascot: string) => `${mascot[0].toUpperCase()}${mascot.slice(1)}`;

export function PicturePicker({ value, onChange, styles }: { value: BotAvatarValue; onChange(avatar: BotAvatarValue): void; styles: Styles }) {
  const c = styles.colors;
  return (
    <View style={{ gap: 12 }}>
      <View accessibilityRole="radiogroup" accessibilityLabel="Picture" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {MASCOTS.map((mascot) => {
          const on = mascot === value.mascot;
          return (
            <Tip
              key={mascot}
              styles={styles}
              tooltip={`${mascotName(mascot)}${on ? " (current)" : ""}`}
              accessibilityRole="radio"
              accessibilityLabel={`Picture ${mascotName(mascot)}`}
              accessibilityState={{ checked: on }}
              onPress={() => onChange({ ...value, mascot })}
              style={{ borderRadius: 14, borderWidth: 2, borderColor: on ? c.accent : "transparent", padding: 2 }}
            >
              <BotAvatar avatar={{ mascot, color: value.color }} size={44} styles={styles} />
            </Tip>
          );
        })}
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Color" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {AVATAR_COLORS.map((color) => {
          const on = color === value.color;
          return (
            <Tip
              key={color}
              styles={styles}
              hoverFill={false}
              tooltip={`${colorName(color)}${on ? " (current)" : ""}`}
              accessibilityRole="radio"
              accessibilityLabel={`Color ${colorName(color)}`}
              accessibilityState={{ checked: on }}
              onPress={() => onChange({ ...value, color })}
              style={(state) => ({ width: styles.compact ? 40 : 28, height: styles.compact ? 40 : 28, borderRadius: 999, backgroundColor: color, borderWidth: on ? 3 : 1, borderColor: on ? c.accent : state.hovered ? c.foregroundMuted : c.border })}
            />
          );
        })}
      </View>
    </View>
  );
}

// An item's status mark: Needs you a slow amber spinner, Working and Waiting a fast blue one; Planned, Done and
// Canceled draw nothing. Always shown with the status word nearby.
export function StatusIcon({ status, styles, size = 14 }: { status: ItemStatus; styles: Styles; size?: number }) {
  return <StatusIndicator state={itemState(status)} colors={styles.colors} size={size} label={status.replace(/_/g, " ")} />;
}
