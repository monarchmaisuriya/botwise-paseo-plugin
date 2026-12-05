import { type PluginScreenProps, type PluginSidebarItemProps, useSubscription, useWorkspace, useRpc, useSettings, useComposers } from "@getpaseo/plugin/client";
import { Icon, SidebarRow } from "@getpaseo/plugin/client/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { type BotChat, chatsSubscription, getBotRpc, acknowledgeResultRpc, sidebarSettings } from "../shared/bots";
import { chatState, chatTitle, chatTooltip, inactiveChat, type RowPlace } from "./bot-chats-model";
import { createChatMenu } from "./chat-menu";
import { useChatPreview } from "./chat-preview";
import { liftOutOfRail } from "./rail-lift";
import { TipPressable } from "./tip-pressable";
import { type TooltipColors, useTooltip } from "./tooltip";
import { StatusIndicator } from "./status-indicator";
import { chatStatus } from "../shared/chat-state";
import { monochromeColor } from "./monochrome";

// "Bots" above the workspaces: the bots' open chats, drawn like Paseo's and Morphise's chat rows. A heading with the open
// count, a priority status indicator, a fold chevron and a button to Botwise; then two-line rows: a leading status,
// the chat's name, and its bot and workspace. Full details stay in the tooltip and spoken label.
// Chats that need the owner come first. The heading stays available even without open chats.

// Survive the item remounting when the sidebar reorders; reset with the app.
let foldedOnThisDevice = false;
const VIEWPORT_ROWS = 5;

type Colors = PluginSidebarItemProps["theme"]["colors"];

function tipColors(c: Colors): TooltipColors {
  return { background: c.surface1, foreground: c.foreground, border: c.border };
}

const hovered = (state: object) => Boolean((state as { hovered?: boolean }).hovered);

// A small square icon button with a tooltip, sized for the pointer or for touch.
function IconButton({ icon, label, onPress, c, touch }: { icon: string; label: string; onPress(): void; c: Colors; touch: boolean }) {
  const tip = useTooltip(label, tipColors(c));
  return (
    <Pressable ref={tip as never} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={(state) => ({ width: touch ? 32 : 24, height: touch ? 32 : 24, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: 6, backgroundColor: hovered(state) || state.pressed ? c.surface2 : "transparent" })}>
      <Icon name={icon} size={14} color={c.foregroundMuted} />
    </Pressable>
  );
}

function ChatRow({ chat, now, c, touch, muteInactive, mutedOpacity, onOpen, onOpenBot, onMenu }: { chat: BotChat; now: number; c: Colors; touch: boolean; muteInactive: boolean; mutedOpacity: number; onOpen(): void; onOpenBot(): void; onMenu(): void }) {
  // The row and its "…" button track hover apart: on web, entering the button can end the row's hover, and the button
  // must stay while the pointer is on it.
  const [rowHovered, setRowHovered] = useState(false);
  const [menuHovered, setMenuHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const ownComposers = useComposers({ agentId: chat.agentId });
  const focusedComposers = useComposers({ focused: true });
  const current = ownComposers.some((composer) => focusedComposers.includes(composer));
  const dim = muteInactive && inactiveChat(chat) && !current && !focused && !rowHovered && !menuHovered;
  const indicatorColors = c;
  const mutedStyle = { opacity: dim ? mutedOpacity / 100 : 1, ...(Platform.OS === "web" && dim ? { filter: "grayscale(1)" } : {}) };
  if (dim && Platform.OS !== "web") c = { ...c, foreground: monochromeColor(c.foreground), foregroundMuted: monochromeColor(c.foregroundMuted), statusSuccess: monochromeColor(c.statusSuccess), statusDanger: monochromeColor(c.statusDanger) };
  const showMenu = touch || Platform.OS !== "web" || rowHovered || menuHovered || focused;
  // No tooltip while the button is hidden, so an empty corner never says "More actions".
  const menuTip = useTooltip(showMenu ? "More actions" : undefined, tipColors(c));
  const workspace = useWorkspace(chat.workspaceId ?? "");
  const preview = useChatPreview(workspace?.hostId ?? "", chat.agentId, chat.updatedAt);
  const place: RowPlace | null = workspace ? { branch: workspace.branch, workspace: workspace.title || workspace.name, project: workspace.projectDisplayName, additions: workspace.diffStat?.additions ?? 0, deletions: workspace.diffStat?.deletions ?? 0 } : null;
  const title = chatTitle(chat);
  const state = chatState(chat);
  const tooltip = chatTooltip(chat, place, preview, now);
  // The row's card opens beside the sidebar, never over the rows and toolbar below, after a longer pause.
  const tip = useTooltip(tooltip, tipColors(c), "outside", 700);
  const indicator = chatStatus(chat);
  const location = place?.branch || place?.workspace;
  const metadata = location ? `${chat.botName} · ${location}` : state.text;

  return (
    <View style={{ marginHorizontal: 8, borderRadius: 8, backgroundColor: current || focused || rowHovered || menuHovered ? c.surface2 : "transparent" }}>
    <Pressable
      ref={tip as never}
      accessibilityRole="button"
      accessibilityLabel={`Open ${title}, ${tooltip.split("\n").slice(1).join(". ")}`}
      accessibilityActions={[{ name: "openBot", label: `Open ${chat.botName}` }, { name: "menu", label: "More actions" }]}
      onAccessibilityAction={(event) => (event.nativeEvent.actionName === "openBot" ? onOpenBot() : event.nativeEvent.actionName === "menu" ? onMenu() : undefined)}
      onPress={onOpen}
      onLongPress={onMenu}
      onHoverIn={() => setRowHovered(true)}
      onHoverOut={() => setRowHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      {...({ onContextMenu: (event: { preventDefault?(): void }) => { event.preventDefault?.(); onMenu(); } } as object)}
      style={(pressState) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: 16,
        paddingRight: 12,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: hovered(pressState) || pressState.pressed ? c.surface2 : "transparent",
      })}
    >
      <View style={{ width: 24, flexShrink: 0, alignItems: "center", alignSelf: "flex-start", paddingTop: 4 }}>
        <StatusIndicator state={indicator} colors={indicatorColors} size={12} label={state.text} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2, marginRight: touch ? 32 : 24 }}>
        <Text testID="botwise-chat-title" style={[{ minWidth: 0, color: current || focused || rowHovered || menuHovered ? c.foreground : c.foregroundMuted, fontSize: touch ? 15 : 14, lineHeight: 20, fontWeight: "400" }, mutedStyle]} numberOfLines={1}>
          {title}
        </Text>
        <Text style={[{ color: c.foregroundMuted, fontSize: 12, lineHeight: 16 }, mutedStyle]} numberOfLines={1}>
          {metadata}
        </Text>
      </View>
    </Pressable>
    <Pressable
      ref={menuTip as never}
      accessibilityRole="button"
      accessibilityLabel={`More actions for ${title}`}
      onPress={onMenu}
      onHoverIn={() => setMenuHovered(true)}
      onHoverOut={() => setMenuHovered(false)}
      onFocus={() => setMenuHovered(true)}
      onBlur={() => setMenuHovered(false)}
      pointerEvents={showMenu ? "auto" : "none"}
      style={(state) => ({ position: "absolute", right: 12, top: 6, width: touch ? 32 : 24, height: touch ? 32 : 24, alignItems: "center", justifyContent: "center", borderRadius: 5, opacity: showMenu ? 1 : 0, backgroundColor: hovered(state) || state.pressed ? c.surface0 : "transparent" })}
    >
      <Icon name="EllipsisVertical" size={14} color={c.foregroundMuted} />
    </Pressable>
    </View>
  );
}

export function BotChatsSection({ theme, layout, openScreen, openPopover }: PluginSidebarItemProps) {
  const settings = useSettings(sidebarSettings);
  const preferences = settings.status === "ready" ? settings.values : sidebarSettings.schema.parse({});
  const { height: windowHeight } = useWindowDimensions();
  const [rowHeights, setRowHeights] = useState<Record<string, number>>({});
  const scroll = useRef<ScrollView>(null);
  const [chats, setChats] = useState<BotChat[]>([]);
  const [total, setTotal] = useState(0);
  useSubscription(chatsSubscription, { sort: preferences.chatSort }, (event) => {
    setChats(event.chats);
    setTotal(event.total);
  });
  const [folded, setFolded] = useState(foldedOnThisDevice);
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
  const touch = layout.compact;
  const viewportRows = chats.slice(0, VIEWPORT_ROWS);
  const viewportHeight = viewportRows.length && viewportRows.every((chat) => rowHeights[chat.agentId] !== undefined) ? viewportRows.reduce((sum, chat) => sum + rowHeights[chat.agentId], 0) + Math.max(0, viewportRows.length - 1) * 2 : null;
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [preferences.chatSort]);
  const waiting = chats.filter((chat) => chatStatus(chat) === "needs_input").length;
  const failed = chats.filter((chat) => chatStatus(chat) === "failed").length;
  const unread = chats.filter((chat) => chatStatus(chat) === "attention").length;
  const working = chats.filter((chat) => ["running", "loading"].includes(chatStatus(chat))).length;
  const toggleFold = () => {
    foldedOnThisDevice = !folded;
    setFolded(!folded);
  };
  const openChat = (chat: BotChat) => openScreen({ screenId: "open-chat", params: { agentId: chat.agentId, botId: chat.botId } });
  const openBots = () => openScreen({ screenId: "bots" });
  const summary = [`${total} open ${total === 1 ? "chat" : "chats"}`, waiting ? `${waiting} waiting for you` : "", failed ? `${failed} failed` : "", unread ? `${unread} unread` : "", working ? `${working} working` : ""].filter(Boolean).join(", ");

  // The anchor always exists, so the web rail step has a fixed place to return the section to.
  return (
    <View ref={anchor} collapsable={false} {...(Platform.OS === "web" ? { dataSet: { botwiseAnchor: "" }, style: { display: "contents" } as never } : {})}>
      <View ref={body} collapsable={false} testID="botwise-bot-chats">
        {(
          <View style={{ paddingBottom: 6 }}>
            <SidebarRow
              icon="Bot"
              label="Bots"
              onPress={toggleFold}
              trailing={
              <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }} accessibilityLabel={summary}>
                {total > 0 ? <View testID="botwise-chat-count" style={{ minWidth: 18, height: 16, paddingHorizontal: 5, borderRadius: 8, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: c.foregroundMuted, fontSize: 10, fontWeight: "600" }}>{total}</Text>
                </View> : null}
                {waiting || failed || unread || working ? <View accessible={false} style={{ width: 16, alignItems: "center" }}><StatusIndicator state={waiting ? "needs_input" : failed ? "failed" : unread ? "attention" : "running"} colors={c} size={10} /></View> : null}
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: !folded }} aria-expanded={!folded} accessibilityLabel={`${folded ? "Show" : "Hide"} Bots. ${summary}`} onPress={toggleFold} style={{ width: touch ? 32 : 24, height: touch ? 32 : 24, alignItems: "center", justifyContent: "center" }}>
                <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={14} color={c.foregroundMuted} />
              </Pressable>
              <IconButton icon="Plus" label="New bot" onPress={() => openScreen({ screenId: "new-bot" })} c={c} touch={touch} />
              <IconButton icon="ArrowUpRight" label="Open Botwise" onPress={openBots} c={c} touch={touch} />
              </View>
              }
            />
            {folded || chats.length === 0 ? null : (
              <ScrollView ref={scroll} testID="botwise-chat-scroll" accessibilityLabel="Bot chats" nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator style={{ flexGrow: 0, flexShrink: 1, maxHeight: windowHeight * 0.5, ...(viewportHeight !== null ? { height: viewportHeight } : {}) }} contentContainerStyle={{ gap: 2 }}>
                {chats.map((chat) => (
                  <View key={chat.agentId} onLayout={(event) => { const height = event.nativeEvent.layout.height; setRowHeights((previous) => { if (previous[chat.agentId] === height) return previous; const current = Object.fromEntries(chats.filter((row) => previous[row.agentId] !== undefined).map((row) => [row.agentId, previous[row.agentId]])); return { ...current, [chat.agentId]: height }; }); }}>
                  <ChatRow
                    key={chat.agentId}
                    chat={chat}
                    now={now}
                    c={c}
                    touch={touch}
                    muteInactive={preferences.muteInactiveChats}
                    mutedOpacity={preferences.mutedChatOpacity}
                    onOpen={() => openChat(chat)}
                    onOpenBot={() => openScreen({ screenId: "bot", params: { botId: chat.botId } })}
                    onMenu={() => openPopover(createChatMenu(chat, () => openChat(chat)))}
                  />
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

// Sidebar items cannot open a chat themselves, so a row opens this screen, which opens the chat at once. Coming back to
// it (or a host without Paseo's navigation) shows buttons to open the chat again or the bot instead.
export function OpenChatScreen({ params, navigation, theme, openScreen }: PluginScreenProps & { openScreen: (input: { screenId: string; params?: Record<string, string> }) => void }) {
  const getBot = useRpc(getBotRpc);
  const acknowledge = useRpc(acknowledgeResultRpc);
  const opened = useRef(false);
  const canOpen = Boolean(params.agentId && navigation?.openAgent);
  const openChat = () => {
    if (params.agentId && navigation?.openAgent) {
      navigation.openAgent({ agentId: params.agentId });
      if (params.botId) void getBot({ botId: params.botId }).then(({ bot }) => { const result = bot.unreadResult; if (result?.agentId === params.agentId) return acknowledge({ botId: bot.id, resultId: result.id, agentId: params.agentId }); }).catch((error) => console.error("botwise: could not mark result viewed", error));
    }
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
    <TipPressable tipColors={tipColors(c)} tooltip={label === "Open chat" ? "Open this chat in its workspace" : "Open the bot's page"} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={(state) => ({ paddingHorizontal: 12, minHeight: 32, justifyContent: "center", borderRadius: 6, borderWidth: 1, borderColor: primary ? c.accent : c.border, backgroundColor: primary ? c.accent : "transparent", opacity: state.pressed ? 0.7 : 1 })}>
      <Text style={{ color: primary ? c.accentForeground : c.foreground, fontSize: 13 }}>{label}</Text>
    </TipPressable>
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
