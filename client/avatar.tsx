import { Icon } from "@getpaseo/plugin/client/ui";
import { View } from "react-native";
import { AVATAR_COLORS, type BotAvatar, DEFAULT_AVATAR_COLOR, DEFAULT_MASCOT, MASCOTS } from "../shared/bots";
import type { ItemStatus } from "../shared/items";
import { type BotTemplate, TEMPLATES } from "../shared/templates";
import { AVATAR_SVGS } from "./avatars";
import { type Styles, Tip } from "./ui";

// A bot's picture: one of Botwise's robot faces on a tile of the bot's color, with an optional status dot.
export function BotAvatar({ avatar, size, dot, styles }: { avatar: BotAvatar | null | undefined; size: number; dot?: "needs" | "working" | null; styles: Styles }) {
  const mascot = avatar?.mascot ?? DEFAULT_MASCOT;
  const c = styles.colors;
  return (
    <View style={{ width: size, height: size }} accessible={false}>
      <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), backgroundColor: avatar?.color ?? DEFAULT_AVATAR_COLOR, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
        <Icon icon={{ svg: AVATAR_SVGS[mascot] ?? AVATAR_SVGS[DEFAULT_MASCOT] }} size={Math.round(size * 0.92)} color={c.foreground} />
      </View>
      {dot ? (
        <View
          style={{
            position: "absolute",
            right: -2,
            bottom: -2,
            width: Math.max(10, size * 0.3),
            height: Math.max(10, size * 0.3),
            borderRadius: 999,
            borderWidth: 2,
            borderColor: c.surface0,
            backgroundColor: dot === "needs" ? c.statusWarning : c.accent,
          }}
        />
      ) : null}
    </View>
  );
}

// The light colors (skipping white) cycle through the templates, so each has a tile of its own.
const TEMPLATE_COLORS = AVATAR_COLORS.filter((color) => color !== "#ffffff").slice(0, 8);

export function templateAvatar(template: BotTemplate): BotAvatar {
  return { mascot: template.mascot as BotAvatar["mascot"], color: TEMPLATE_COLORS[Math.max(0, TEMPLATES.indexOf(template)) % TEMPLATE_COLORS.length] };
}

// Spoken and hovered names for the colours, in the order of AVATAR_COLORS.
export const COLOR_NAMES = ["Sky", "White", "Lavender", "Pink", "Peach", "Butter", "Sage", "Mint", "Slate", "Charcoal", "Ink"];
const colorName = (color: string) => COLOR_NAMES[(AVATAR_COLORS as readonly string[]).indexOf(color)] ?? color;
const mascotName = (mascot: string) => `${mascot[0].toUpperCase()}${mascot.slice(1)}`;

export function PicturePicker({ value, onChange, styles }: { value: BotAvatar; onChange(avatar: BotAvatar): void; styles: Styles }) {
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

// Orca's status icons: Needs you a filled dot, In progress a ring, Waiting a hollow ring, Planned a dashed
// circle, Done a check, Canceled a slashed circle. Always shown with the status word nearby.
export function StatusIcon({ status, styles, size = 14 }: { status: ItemStatus; styles: Styles; size?: number }) {
  const c = styles.colors;
  switch (status) {
    case "needs_you":
      return <View style={{ width: size - 4, height: size - 4, margin: 2, borderRadius: 999, backgroundColor: c.statusWarning }} />;
    case "working":
      return <Icon name="LoaderCircle" size={size} color={c.accent} />;
    case "waiting":
      return <Icon name="CircleDashed" size={size} color={c.statusWarning} />;
    case "planned":
      return <Icon name="CircleDotDashed" size={size} color={c.foregroundMuted} />;
    case "done":
      return <Icon name="CircleCheck" size={size} color={c.statusSuccess} />;
    case "canceled":
      return <Icon name="CircleSlash" size={size} color={c.foregroundMuted} />;
  }
}
