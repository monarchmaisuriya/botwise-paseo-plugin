import { type PluginSidebarItemProps, useSubscription } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { attentionSubscription, type BotAttention, botsToShow, needingYou } from "../shared/bots";
import { useSidebarMode } from "./sidebar-settings";

const SHOWN = 5;

// Survives the item remounting when the sidebar reorders; resets with the app.
let foldedOnThisDevice = false;

// Marks the block for Morphise's navigation layout, which keeps it out of its tile grid. On native the attribute
// does nothing; React Native Web turns `dataSet` into data- attributes.
const BLOCK = { dataSet: { morphiseNavBlock: "" } } as object;

export function attentionSummary(bot: BotAttention): string {
  const count = bot.permission + bot.error;
  if (count === 0) return bot.open === 0 ? "No conversations" : `${bot.open} conversation${bot.open === 1 ? "" : "s"}`;
  const reasons = [bot.permission ? "Waiting for approval" : null, bot.error ? "Stopped with an error" : null].filter(Boolean).join(" · ");
  return `${count} need${count === 1 ? "s" : ""} you · ${reasons}`;
}

// The owner's bots in the sidebar, drawn the way Morphise draws due reminders: a heading with a count and fold
// chevron, then two-line rows. Shows only bots that need the owner, or every bot, by the device setting. The list
// comes from the daemon, which sees pending approvals. Renders nothing when there is nothing to show, while
// connecting, and if the plugin's server is unavailable.
export function BotsAttention({ theme, layout, openScreen }: PluginSidebarItemProps) {
  const [bots, setBots] = useState<BotAttention[]>([]);
  useSubscription(attentionSubscription, {}, (event) => setBots(event.bots));
  const { mode } = useSidebarMode();
  const [folded, setFolded] = useState(foldedOnThisDevice);
  const [showAll, setShowAll] = useState(false);

  const listed = botsToShow(bots, mode);
  if (listed.length === 0) return null;
  const c = theme.colors;
  const waiting = needingYou(bots);
  const shown = showAll ? listed : listed.slice(0, SHOWN);
  const toggle = () => {
    foldedOnThisDevice = !folded;
    setFolded(!folded);
  };
  const rowHeight = layout.compact ? 48 : 40;
  const hovered = (state: object) => Boolean((state as { hovered?: boolean }).hovered);
  // The heading counts what matters: in "all" mode, how many bots need you (shown in the warning colour), else
  // the number of bots listed.
  const headingCount = mode === "all" ? waiting : listed.length;
  const headingLabel = mode === "all" ? `Bots, ${listed.length} listed, ${waiting} need${waiting === 1 ? "s" : ""} you` : `Bots that need you, ${listed.length}`;

  return (
    <View {...BLOCK} testID="botwise-attention" style={{ paddingHorizontal: 8, paddingBottom: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: !folded }}
        accessibilityLabel={`${folded ? "Expand" : "Collapse"} ${headingLabel}`}
        onPress={toggle}
        style={(state) => ({ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 28, paddingHorizontal: 8, borderRadius: 6, backgroundColor: hovered(state) ? c.surface2 : "transparent" })}
      >
        <Text style={{ color: c.foregroundMuted, fontSize: 12, fontWeight: "600" }}>Bots</Text>
        {headingCount > 0 ? <Text style={{ color: mode === "all" ? c.statusWarning : c.foregroundMuted, fontSize: 12 }}>{headingCount}</Text> : null}
        <View style={{ flex: 1 }} />
        <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={12} color={c.foregroundMuted} />
      </Pressable>
      {folded
        ? null
        : shown.map((bot) => {
            const needs = bot.permission + bot.error > 0;
            return (
              <Pressable
                key={bot.botId}
                accessibilityRole="button"
                accessibilityLabel={`Open ${bot.name}: ${attentionSummary(bot)}`}
                onPress={() => openScreen({ screenId: "bot", params: { botId: bot.botId } })}
                style={(state) => ({ flexDirection: "row", alignItems: "flex-start", gap: 8, minHeight: rowHeight, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: hovered(state) || state.pressed ? c.surface2 : "transparent" })}
              >
                <View style={{ height: 20, justifyContent: "center" }}>
                  <Icon name="Bot" size={14} color={needs ? c.statusWarning : c.foregroundMuted} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ color: c.foreground, fontSize: 14, lineHeight: 20 }} numberOfLines={1}>
                    {bot.name}
                  </Text>
                  <Text style={{ color: needs ? c.statusWarning : c.foregroundMuted, fontSize: 12, lineHeight: 16 }} numberOfLines={1}>
                    {attentionSummary(bot)}
                  </Text>
                </View>
              </Pressable>
            );
          })}
      {!folded && listed.length > SHOWN ? (
        <Pressable accessibilityRole="button" accessibilityLabel={showAll ? "Show fewer bots" : `Show ${listed.length - SHOWN} more bots`} onPress={() => setShowAll(!showAll)} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 28, paddingHorizontal: 8 }}>
          <Icon name={showAll ? "ChevronUp" : "ChevronDown"} size={14} color={c.foregroundMuted} />
          <Text style={{ color: c.foregroundMuted, fontSize: 13 }}>{showAll ? "Show less" : "Show more"}</Text>
          {showAll ? null : <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{listed.length - SHOWN}</Text>}
        </Pressable>
      ) : null}
    </View>
  );
}
