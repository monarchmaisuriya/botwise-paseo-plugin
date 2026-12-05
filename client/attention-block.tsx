import { type PluginSidebarItemProps, useRpc, useSubscription } from "@getpaseo/plugin/client";
import { Icon, SidebarRow } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import { TipPressable } from "./tip-pressable";
import { attentionSubscription, type BotAttention, schedulerPingRpc, needingYou, needs, sidebarState } from "../shared/bots";
import { BotAvatar } from "./avatar";
import { useStyles } from "./ui";
import { useSidebarMode } from "./sidebar-settings";
import type { StatusState } from "./status-model";
import { observeSidebarEnvironment } from "./sidebar-environment";

const SHOWN = 5;

// Survives the item remounting when the sidebar reorders; resets with the app.
let foldedOnThisDevice = false;

// Marks the block for Morphise's navigation layout, which keeps it out of its tile grid. On native the attribute
// does nothing; React Native Web turns `dataSet` into data- attributes.
const BLOCK = { dataSet: { morphiseNavBlock: "" } } as object;

export function attentionSummary(bot: BotAttention): string {
  const count = needs(bot);
  if (count === 0) return bot.open === 0 ? "Idle" : `${bot.open} chat${bot.open === 1 ? "" : "s"}`;
  const reasons = [bot.items ? (bot.items === 1 ? "A decision" : `${bot.items} decisions`) : null, bot.permission ? "Waiting for approval" : null, bot.error ? "Stopped with an error" : null].filter(Boolean).join(" · ");
  return `${count} needs you · ${reasons}`;
}

// The owner's bots in the sidebar, drawn the way Morphise draws due reminders: a heading with a count and fold
// chevron, then two-line rows. Shows only bots that need the owner, or every bot, by the device setting. The list
// comes from the daemon, which sees pending approvals. While turned on it always draws at least one row, so the way
// to Botwise never disappears: a quiet "Botwise" row when there are no bots or nothing needs the owner.
// The row tooltips say what a press does: "Botwise" alone on the quiet row reads as a label, not an action.
function tooltipFor(label: string): string {
  return label === "Botwise" ? "Open Botwise" : label;
}

export function BotsAttention({ theme, layout, openScreen }: PluginSidebarItemProps) {
  const [bots, setBots] = useState<BotAttention[] | null>(null);
  useSubscription(attentionSubscription, {}, (event) => setBots(event.bots));
  // The subscription itself hands the daemon connection to Botwise's scheduler; this ping covers a sidebar
  // that mounts while the subscription is still connecting.
  const ping = useRpc(schedulerPingRpc);
  useEffect(() => {
    void ping({}).catch(() => undefined);
  }, [ping]);
  const { mode } = useSidebarMode();
  const [folded, setFolded] = useState(foldedOnThisDevice);
  const [showAll, setShowAll] = useState(false);
  const anchor = useRef<View>(null);
  const [morphise, setMorphise] = useState(false);
  useLayoutEffect(() => {
    if (Platform.OS !== "web") return;
    return observeSidebarEnvironment(anchor.current, setMorphise);
  }, []);

  const c = theme.colors;
  const tipColors = { background: c.surface1, foreground: c.foreground, border: c.border };
  const avatarStyles = useStyles(theme, layout.compact);
  const rowHeight = layout.compact ? 48 : 40;
  const hovered = (state: object) => Boolean((state as { hovered?: boolean }).hovered);
  const openBots = () => openScreen({ screenId: "bots" });
  const state = sidebarState(bots, mode);

  // Every state renders inside this one marked block, so Morphise always sees a single full-width slot.
  const block = (children: ReactNode) => (
    <View {...BLOCK} ref={anchor} testID="botwise-attention" style={morphise ? { paddingHorizontal: 8, paddingBottom: 4 } : undefined}>
      {morphise ? children : <SidebarRow icon="Bot" label="Botwise" onPress={openBots} />}
    </View>
  );
  const row = (key: string, title: string, detail: string | null, tone: "warning" | "muted", label: string, onPress: () => void, avatar?: BotAttention["avatar"], indicator?: StatusState) => (
    <TipPressable
      tipColors={tipColors}
      tooltip={tooltipFor(label)}
      key={key}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={(pressState) => ({ flexDirection: "row", alignItems: "flex-start", gap: 8, minHeight: rowHeight, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: hovered(pressState) || pressState.pressed ? c.surface2 : "transparent" })}
    >
      {avatar ? (
        <View style={{ paddingTop: 2 }}>
          <BotAvatar avatar={avatar} size={28} state={indicator ?? "done"} styles={avatarStyles} />
        </View>
      ) : (
        <View style={{ height: 20, justifyContent: "center" }}>
          <View style={{ width: 14, height: 14, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
            <Icon name="Bot" size={14} color={tone === "warning" ? c.statusWarning : c.foregroundMuted} />
          </View>
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: c.foreground, fontSize: 14, lineHeight: 20 }} numberOfLines={1}>
          {title}
        </Text>
        {detail ? (
          <Text style={{ color: tone === "warning" ? c.statusWarning : c.foregroundMuted, fontSize: 12, lineHeight: 16 }} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
    </TipPressable>
  );

  if (state.kind === "connecting") return block(row("bots", "Botwise", null, "muted", "Botwise", openBots));
  if (state.kind === "empty") return block(row("bots", "Botwise", "Create your first bot", "muted", "Botwise", openBots));
  if (state.kind === "calm") {
    const detail = `Nothing needs you · ${state.bots} bot${state.bots === 1 ? "" : "s"}`;
    return block(row("bots", "Botwise", detail, "muted", "Botwise", openBots));
  }

  const listed = state.bots;
  const waiting = needingYou(listed);
  const shown = showAll ? listed : listed.slice(0, SHOWN);
  const toggle = () => {
    foldedOnThisDevice = !folded;
    setFolded(!folded);
  };
  // The heading counts what matters: in "all" mode, how many bots need you (shown in the warning colour), else
  // the number of bots listed.
  const headingCount = mode === "all" ? waiting : listed.length;
  const headingLabel = mode === "all" ? `Botwise, ${listed.length} bots listed, ${waiting} need${waiting === 1 ? "s" : ""} you` : `Botwise, ${listed.length} bot${listed.length === 1 ? "" : "s"} that need you`;

  return block(
    <>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <TipPressable tipColors={tipColors}
          accessibilityRole="button"
          accessibilityState={{ expanded: !folded }}
          accessibilityLabel={`${folded ? "Expand" : "Collapse"} ${headingLabel}`}
          onPress={toggle}
          style={(pressState) => ({ flex: 1, flexDirection: "row", alignItems: "center", gap: 6, minHeight: layout.compact ? 40 : 28, paddingHorizontal: 8, borderRadius: 6, backgroundColor: hovered(pressState) ? c.surface2 : "transparent" })}
        >
          {/* Leading icon: Morphise's app rail shows this block as its first labelled button that starts with an icon. */}
          <Icon name="Bot" size={12} color={c.foregroundMuted} />
          <Text style={{ color: c.foregroundMuted, fontSize: 12, fontWeight: "600" }}>Botwise</Text>
          {headingCount > 0 ? <Text style={{ color: mode === "all" ? c.statusWarning : c.foregroundMuted, fontSize: 12 }}>{headingCount}</Text> : null}
          <View style={{ flex: 1 }} />
          {/* Wrapped, so Morphise's app rail (which keeps only a button's icons) hides it with the label. */}
          <View>
            <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={12} color={c.foregroundMuted} />
          </View>
        </TipPressable>
        <TipPressable tipColors={tipColors}
          accessibilityRole="button"
          accessibilityLabel="Botwise"
          tooltip="Open Botwise"
          onPress={openBots}
          style={(pressState) => ({ width: layout.compact ? 40 : 28, height: layout.compact ? 40 : 28, alignItems: "center", justifyContent: "center", borderRadius: 6, backgroundColor: hovered(pressState) ? c.surface2 : "transparent" })}
        >
          <Icon name="ArrowUpRight" size={12} color={c.foregroundMuted} />
        </TipPressable>
      </View>
      {folded
        ? null
        : shown.map((bot) => {
            const waiting = needs(bot) > 0;
            return row(bot.botId, bot.name, attentionSummary(bot), waiting ? "warning" : "muted", `Open ${bot.name}: ${attentionSummary(bot)}`, () => openScreen({ screenId: "bot", params: { botId: bot.botId } }), bot.avatar, bot.permission || bot.items ? "needs_input" : bot.error ? "failed" : "done");
          })}
      {!folded && listed.length > SHOWN ? (
        <TipPressable tipColors={tipColors} accessibilityRole="button" accessibilityLabel={showAll ? "Show fewer bots" : `Show ${listed.length - SHOWN} more bots`} onPress={() => setShowAll(!showAll)} style={(pressState) => ({ flexDirection: "row", alignItems: "center", gap: 6, minHeight: layout.compact ? 40 : 28, paddingHorizontal: 8, borderRadius: 6, backgroundColor: hovered(pressState) ? c.surface2 : "transparent" })}>
          <Icon name={showAll ? "ChevronUp" : "ChevronDown"} size={12} color={c.foregroundMuted} />
          <Text style={{ color: c.foregroundMuted, fontSize: 13 }}>{showAll ? "Show less" : "Show more"}</Text>
          {showAll ? null : <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{listed.length - SHOWN}</Text>}
        </TipPressable>
      ) : null}
    </>,
  );
}
