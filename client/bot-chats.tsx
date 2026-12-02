import { type PluginScreenProps, type PluginSidebarItemProps, useSubscription } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { type BotChat, chatsSubscription } from "../shared/bots";
import { BotAvatar } from "./avatar";
import { CHATS_SHOWN, chatLine, shortAge } from "./bot-chats-model";
import { liftOutOfRail } from "./rail-lift";
import { useStyles } from "./ui";

// "Bot chats" above the workspaces, drawn like Morphise's Reminders section: a heading with a count and a fold chevron,
// two-line rows, then Show more / Show less. Nothing is drawn while there are no open bot chats.
// Survive the item remounting when the sidebar reorders; reset with the app.
let foldedOnThisDevice = false;
let expandedOnThisDevice = false;

export function BotChatsSection({ theme, layout, openScreen }: PluginSidebarItemProps) {
  const [chats, setChats] = useState<BotChat[]>([]);
  const [total, setTotal] = useState(0);
  useSubscription(chatsSubscription, {}, (event) => {
    setChats(event.chats);
    setTotal(event.total);
  });
  const [folded, setFolded] = useState(foldedOnThisDevice);
  const [expanded, setExpanded] = useState(expandedOnThisDevice);
  const [now, setNow] = useState(Date.now());
  // Ages tick once a minute, only while there is something to show.
  const visible = chats.length > 0 && !folded;
  useEffect(() => {
    if (!visible) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [visible]);
  const anchor = useRef<View>(null);
  const body = useRef<View>(null);
  // A layout effect, so the cleanup puts the section back under its anchor before React removes the anchor.
  useLayoutEffect(() => (Platform.OS === "web" ? liftOutOfRail(anchor.current, body.current) : undefined), []);

  const c = theme.colors;
  const avatarStyles = useStyles(theme, layout.compact);
  const touch = layout.compact;
  const hovered = (state: object) => Boolean((state as { hovered?: boolean }).hovered);
  const ordered = chats;
  const shown = expanded ? ordered : ordered.slice(0, CHATS_SHOWN);
  const waiting = ordered.filter((chat) => chat.needsYou).length;
  const toggleFold = () => {
    foldedOnThisDevice = !folded;
    setFolded(!folded);
  };
  const toggleMore = (next: boolean) => {
    expandedOnThisDevice = next;
    setExpanded(next);
  };
  const more = (label: string, spoken: string, icon: string, count: number | null, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={spoken} onPress={onPress} style={(state) => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: touch ? 40 : 28, marginHorizontal: 8, paddingHorizontal: 8, borderRadius: 8, backgroundColor: hovered(state) ? c.surface2 : "transparent" })}>
      <View style={{ width: 16, alignItems: "center" }}>
        <Icon name={icon} size={14} color={c.foregroundMuted} />
      </View>
      <Text style={{ color: c.foregroundMuted, fontSize: 13 }}>{label}</Text>
      {count ? <Text style={{ color: c.foregroundMuted, fontSize: 12, opacity: 0.6 }}>{count}</Text> : null}
    </Pressable>
  );

  // The anchor always exists, so the web rail step has a fixed place to return the section to.
  return (
    <View ref={anchor} collapsable={false}>
      <View ref={body} collapsable={false} testID="botwise-bot-chats">
        {ordered.length === 0 ? null : (
          <View style={{ paddingBottom: 4 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: !folded }}
              accessibilityLabel={`${folded ? "Expand" : "Collapse"} Bot chats, ${total} ${total === 1 ? "chat" : "chats"}${waiting ? `, ${waiting} need${waiting === 1 ? "s" : ""} you` : ""}`}
              onPress={toggleFold}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: touch ? 40 : 28, paddingLeft: 16, paddingRight: 12, marginTop: 4 }}
            >
              <Text style={{ color: c.foregroundMuted, fontSize: 12, flexShrink: 1 }} numberOfLines={1}>
                Bot chats
              </Text>
              <Text style={{ color: c.foregroundMuted, fontSize: 12, opacity: 0.6 }}>{total}</Text>
              {waiting ? (
                <View accessible={false} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.statusWarning }} />
                  <Text style={{ color: c.statusWarning, fontSize: 12 }}>{waiting} need{waiting === 1 ? "s" : ""} you</Text>
                </View>
              ) : null}
              <View style={{ flex: 1 }} />
              <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={12} color={c.foregroundMuted} />
            </Pressable>
            {folded
              ? null
              : shown.map((chat) => {
                  const title = chat.title || "Untitled chat";
                  const line = chatLine(chat);
                  return (
                    <Pressable
                      key={chat.agentId}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${title}. ${line}`}
                      onPress={() => openScreen({ screenId: "open-chat", params: { agentId: chat.agentId, botId: chat.botId } })}
                      style={(state) => ({ flexDirection: "row", alignItems: "flex-start", gap: 8, marginHorizontal: 8, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8, backgroundColor: hovered(state) || state.pressed ? c.surface2 : "transparent" })}
                    >
                      <View style={{ paddingTop: 1 }}>
                        <BotAvatar avatar={chat.avatar} size={18} dot={chat.needsYou ? "needs" : chat.status === "running" ? "working" : null} styles={avatarStyles} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 20 }}>
                          <Text style={{ color: c.foreground, fontSize: 14, flexShrink: 1 }} numberOfLines={1}>
                            {title}
                          </Text>
                          <Text style={{ color: c.foregroundMuted, fontSize: 12, opacity: 0.7, marginLeft: "auto", flexShrink: 0 }} numberOfLines={1}>
                            {shortAge(chat.updatedAt, now)}
                          </Text>
                        </View>
                        <Text style={{ color: chat.needsYou ? c.statusWarning : c.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
                          {line}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
            {!folded && shown.length < ordered.length ? more("Show more", `Show ${ordered.length - shown.length} more bot chats`, "ChevronDown", ordered.length - shown.length, () => toggleMore(true)) : null}
            {!folded && expanded && ordered.length > CHATS_SHOWN ? more("Show less", "Show fewer bot chats", "ChevronUp", null, () => toggleMore(false)) : null}
          </View>
        )}
      </View>
    </View>
  );
}

// Sidebar items cannot open a chat themselves, so a row opens this screen, which opens the chat at once. Coming back to
// it (or a host without Paseo's navigation) shows buttons to open the chat again or the bot instead.
export function OpenChatScreen({ params, navigation, theme, openScreen }: PluginScreenProps & { openScreen: (input: { screenId: string; params?: Record<string, string> }) => void }) {
  const opened = useRef(false);
  const canOpen = Boolean(params.agentId && navigation?.openAgent);
  const openChat = () => {
    if (params.agentId && navigation?.openAgent) navigation.openAgent({ agentId: params.agentId });
  };
  const openBot = () => {
    if (params.botId) openScreen({ screenId: "bot", params: { botId: params.botId } });
  };
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (canOpen) openChat();
    else openBot();
  });
  const c = theme.colors;
  const button = (label: string, onPress: () => void, primary: boolean) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={(state) => ({ paddingHorizontal: 12, minHeight: 32, justifyContent: "center", borderRadius: 6, borderWidth: 1, borderColor: primary ? c.accent : c.border, backgroundColor: primary ? c.accent : "transparent", opacity: state.pressed ? 0.7 : 1 })}>
      <Text style={{ color: primary ? c.accentForeground : c.foreground, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ padding: 24, gap: 12 }}>
      <Text style={{ color: c.foregroundMuted, fontSize: 13 }}>{canOpen ? "This chat opens in its workspace." : "This app cannot open the chat from here."}</Text>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        {canOpen ? button("Open chat", openChat, true) : null}
        {params.botId ? button("Open bot", openBot, !canOpen) : null}
      </View>
    </View>
  );
}
