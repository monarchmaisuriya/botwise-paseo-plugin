import { type PluginScreenProps, type PluginSidebarItemProps, useSubscription, useWorkspace, useRpc, useSettings, useComposers } from "@getpaseo/plugin/client";
import { Icon, ProjectIcon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { type BotChat, chatsSubscription, getBotRpc, acknowledgeResultRpc, sidebarSettings } from "../shared/bots";
import { BotAvatar } from "./avatar";
import { chatState, chatTitle, chatTooltip, headerCounts, inactiveChat, type RowPlace, shortAge } from "./bot-chats-model";
import { ChatMenu } from "./chat-menu";
import { RowMenu } from "./row-menu";
import { useChatPreview } from "./chat-preview";
import { liftOutOfRail } from "./rail-lift";
import { TipPressable } from "./tip-pressable";
import { type TooltipColors, useTooltip } from "./tooltip";
import { useStyles } from "./ui";
import { StatusIndicator } from "./status-indicator";
import { statusColor } from "./status-model";
import { chatStatus } from "../shared/chat-state";
import { monochromeColor } from "./monochrome";
import { fontScale } from "./font-scale";

// "Bots" within Morphise's sidebar: the bots' open chats. A heading with the open
// count, a "waiting" badge, a fold chevron and a button to Botwise; then three-line rows: status and the chat's name
// with its age, the bot with the bot's latest message, and where it works (branch, workspace, changed
// lines). Chats that need the owner come first. Every control has a tooltip.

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

function ChatRow({ chat, now, c, theme, openScreen, touch, avatarStyles, muteInactive, mutedOpacity, onOpen, onOpenBot }: { chat: BotChat; now: number; c: Colors; theme: PluginSidebarItemProps["theme"]; openScreen: PluginSidebarItemProps["openScreen"]; touch: boolean; avatarStyles: ReturnType<typeof useStyles>; muteInactive: boolean; mutedOpacity: number; onOpen(): void; onOpenBot(): void }) {
  // The row and its "…" button track hover apart: on web, entering the button can end the row's hover, and the button
  // must stay while the pointer is on it.
  const [rowHovered, setRowHovered] = useState(false);
  const [menuHovered, setMenuHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const row = useRef<View>(null);
  const onMenu = () => setMenuOpen(true);
  const ownComposers = useComposers({ agentId: chat.agentId });
  const focusedComposers = useComposers({ focused: true });
  const current = ownComposers.some((composer) => focusedComposers.includes(composer));
  const dim = muteInactive && inactiveChat(chat) && !current && !focused && !rowHovered && !menuHovered;
  const font = fontScale(theme.fontSize);
  const mutedStyle = { opacity: dim ? mutedOpacity / 100 : 1, ...(Platform.OS === "web" && dim ? { filter: "grayscale(1)" } : {}) };
  if (dim && Platform.OS !== "web") c = { ...c, foreground: monochromeColor(c.foreground), foregroundMuted: monochromeColor(c.foregroundMuted), statusSuccess: monochromeColor(c.statusSuccess), statusDanger: monochromeColor(c.statusDanger) };
  const showMenu = touch || rowHovered || menuHovered || menuOpen || focused;
  const botTip = useTooltip(`Open ${chat.botName}'s page`, tipColors(c));
  // No tooltip while the button is hidden, so an empty corner never says "More actions".
  const menuTip = useTooltip(showMenu ? "More actions" : undefined, tipColors(c));
  const workspace = useWorkspace(chat.workspaceId ?? "");
  const preview = useChatPreview(workspace?.hostId ?? "", chat.agentId, chat.updatedAt);
  const place: RowPlace | null = workspace ? { branch: workspace.branch, workspace: workspace.title || workspace.name, project: workspace.projectDisplayName, additions: workspace.diffStat?.additions ?? 0, deletions: workspace.diffStat?.deletions ?? 0 } : null;
  const title = chatTitle(chat);
  const state = chatState(chat);
  const age = shortAge(chat.updatedAt, now);
  const tooltip = chatTooltip(chat, place, preview, now);
  // The row's card opens beside the sidebar, never over the rows and toolbar below, after a longer pause.
  const tip = useTooltip(tooltip, tipColors(c), "outside", 700);
  const indicator = chatStatus(chat);
  const toneColor = statusColor(c, indicator);
  const waitingRow = indicator === "needs_input" || indicator === "failed";
  const attentionColor = indicator === "failed" ? c.statusDanger : c.statusWarning;
  const meta: ReactNode[] = [];
  if (place?.branch) meta.push(<Meta key="branch" icon="GitBranch" text={place.branch} c={c} font={font} />);
  else if (place?.workspace) meta.push(<Meta key="workspace" icon={workspace?.project ? <ProjectIcon project={workspace.project} size={12} displayName={workspace.projectDisplayName ?? undefined} /> : "Folder"} text={place.workspace} c={c} font={font} />);
  if (place && (place.additions || place.deletions)) {
    meta.push(
      <View key="diff" style={{ flexDirection: "row", gap: 4, flexShrink: 0 }}>
        <Text style={{ color: c.statusSuccess, fontSize: font(11) }}>+{place.additions}</Text>
        <Text style={{ color: c.statusDanger, fontSize: font(11) }}>−{place.deletions}</Text>
      </View>,
    );
  }
  if (chat.source === "env") meta.push(<Meta key="outside" icon="Radio" text="From outside" c={c} font={font} />);
  if (chat.pending > 1) meta.push(<Meta key="pending" icon="Hand" text={`${chat.pending} requests`} c={c} color={c.statusWarning} font={font} />);

  return (
    <><Pressable
      ref={(node) => { row.current = node; tip(node); }}
      accessibilityRole="button"
      accessibilityLabel={`Open ${chat.pinned ? "pinned chat " : ""}${title}, ${state.text}, ${age === "now" ? "just now" : `${age} ago`}${preview ? `. ${preview}` : ""}`}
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
        alignItems: "flex-start",
        gap: 10,
        marginHorizontal: 8,
        paddingLeft: 8,
        paddingRight: 8,
        paddingVertical: touch ? 9 : 7,
        borderRadius: 8,
        borderLeftWidth: 2,
        borderLeftColor: waitingRow ? attentionColor : "transparent",
        backgroundColor: hovered(pressState) || pressState.pressed ? c.surface2 : waitingRow ? `${attentionColor}14` : "transparent",
      })}
    >
      {/* Provider identity is in the tooltip, not a static mark that resembles activity. */}
      <View style={[{ width: 28, alignItems: "center", gap: 5, paddingTop: 1 }, mutedStyle]}>
        <Pressable ref={botTip as never} accessibilityRole="button" accessibilityLabel={`Open ${chat.botName}'s page`} onPress={onOpenBot} hitSlop={4} style={(state) => ({ borderRadius: 7, opacity: state.pressed ? 0.7 : 1, transform: [{ scale: hovered(state) ? 1.06 : 1 }] })}>
          <BotAvatar avatar={chat.avatar} size={22} state={indicator} styles={avatarStyles} monochrome={dim && Platform.OS !== "web"} />
        </Pressable>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 18 }}>
          {chat.pinned ? <View accessibilityLabel="Pinned" style={mutedStyle}><Icon name="Pin" size={11} color={c.foregroundMuted} /></View> : null}
          <Text testID="botwise-chat-title" style={[{ flex: 1, minWidth: 0, color: c.foreground, fontSize: font(13), fontWeight: waitingRow ? "600" : "500" }, mutedStyle]} numberOfLines={1}>
            {title}
          </Text>
          {/* The age and the menu button share one slot; both stay mounted so hovering never moves anything. */}
          <View style={[{ flexShrink: 0, minWidth: 24, height: 18, alignItems: "flex-end", justifyContent: "center" }, mutedStyle]}>
            <Text style={{ color: c.foregroundMuted, fontSize: font(11), opacity: showMenu ? 0 : 0.75 }} numberOfLines={1}>
              {age}
            </Text>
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
              hitSlop={6}
              style={(state) => ({ position: "absolute", right: -4, top: -2, width: 24, height: 22, alignItems: "center", justifyContent: "center", borderRadius: 5, opacity: showMenu ? 1 : 0, backgroundColor: hovered(state) || state.pressed ? c.surface0 : "transparent" })}
            >
              <Icon name="Ellipsis" size={14} color={c.foregroundMuted} />
            </Pressable>
          </View>
        </View>
        <Text style={[{ color: c.foregroundMuted, fontSize: font(12) }, mutedStyle]} numberOfLines={1}>
          <Text style={{ color: state.tone === "muted" ? c.foregroundMuted : toneColor, fontWeight: state.tone === "muted" ? "400" : "500" }}>{state.text}</Text>
           {preview ? <Text style={{ opacity: 0.85 }}>{` — ${preview}`}</Text> : null}
        </Text>
        {meta.length ? <View style={[{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 16, overflow: "hidden" }, mutedStyle]}>{meta}</View> : null}
      </View>
    </Pressable>
    {menuOpen ? <RowMenu anchor={row} close={() => setMenuOpen(false)} background={theme.colors.surface1} border={theme.colors.border}><ChatMenu chat={chat} openChat={onOpen} theme={theme} close={() => setMenuOpen(false)} openScreen={openScreen} /></RowMenu> : null}</>
  );
}

// `icon` is a Paseo icon name, or a node drawn in its place (the project's own icon).
function Meta({ icon, text, c, color, font }: { icon: string | ReactNode; text: string; c: Colors; color?: string; font: ReturnType<typeof fontScale> }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0, flexShrink: 1 }}>
      {/* A fixed box that never shrinks, so a long label beside it cannot squeeze the icon smaller. */}
      <View style={{ width: 12, height: 12, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
        {typeof icon === "string" ? <Icon name={icon} size={11} color={color ?? c.foregroundMuted} /> : icon}
      </View>
      <Text style={{ color: color ?? c.foregroundMuted, fontSize: font(11), opacity: color ? 1 : 0.85, flexShrink: 1 }} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

export function BotChatsSection({ theme, layout, openScreen }: PluginSidebarItemProps) {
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
  const font = fontScale(theme.fontSize);
  const avatarStyles = useStyles(theme, layout.compact);
  const touch = layout.compact;
  const viewportRows = chats.slice(0, VIEWPORT_ROWS);
  const viewportHeight = viewportRows.length && viewportRows.every((chat) => rowHeights[chat.agentId] !== undefined) ? viewportRows.reduce((sum, chat) => sum + rowHeights[chat.agentId], 0) + Math.max(0, viewportRows.length - 1) * 2 : null;
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [preferences.chatSort]);
  const { needsYou: waiting, failed, unread, working } = headerCounts(chats);
  const toggleFold = () => {
    foldedOnThisDevice = !folded;
    setFolded(!folded);
  };
  const openChat = (chat: BotChat) => openScreen({ screenId: "open-chat", params: { agentId: chat.agentId, botId: chat.botId } });
  const openBots = () => openScreen({ screenId: "bots" });
  const summary = [`${total} open ${total === 1 ? "chat" : "chats"}`, waiting ? `${waiting} waiting for you` : "", failed ? `${failed} failed` : "", unread ? `${unread} unread` : "", working ? `${working} working` : ""].filter(Boolean).join(", ");

  if (Platform.OS !== "web") return null;

  // The anchor always exists on web, so cleanup can restore React's original parent.
  return (
    <View ref={anchor} collapsable={false} {...(Platform.OS === "web" ? { dataSet: { botwiseAnchor: "" }, style: { display: "contents" } as never } : {})}>
      <View ref={body} collapsable={false} testID="botwise-bot-chats" style={{ display: "none" }}>
        {(
          <View style={{ paddingBottom: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 2, height: touch ? 44 : 32, flexShrink: 0, paddingHorizontal: 8, marginTop: 4 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: !folded }}
                accessibilityLabel={`${folded ? "Show" : "Hide"} Bots. ${summary}`}
                onPress={toggleFold}
                style={(state) => ({ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, height: touch ? 44 : 32, paddingHorizontal: 8, borderRadius: 6, backgroundColor: hovered(state) ? c.surface2 : "transparent" })}
              >
                <View accessible={false}>
                  <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={12} color={c.foregroundMuted} />
                </View>
                <Text style={{ color: c.foregroundMuted, fontSize: font(12), fontWeight: "600", letterSpacing: 0.2, flexShrink: 0 }} numberOfLines={1}>
                  Bots
                </Text>
                {total > 0 ? <View testID="botwise-chat-count" style={{ minWidth: 18, height: 16, paddingHorizontal: 5, borderRadius: 8, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: c.foregroundMuted, fontSize: font(10), fontWeight: "600" }}>{total}</Text>
                </View> : null}
                {waiting ? (
                  <View accessible={false} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, height: 16, borderRadius: 8, flexShrink: 1, minWidth: 0, backgroundColor: `${c.statusWarning}22` }}>
                    <StatusIndicator state="needs_input" colors={c} size={10} />
                    <Text style={{ color: c.statusWarning, fontSize: font(10), fontWeight: "600" }} numberOfLines={1}>
                      {waiting} waiting
                    </Text>
                  </View>
                ) : null}
                {failed ? <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}><StatusIndicator state="failed" colors={c} size={10} /><Text style={{ color: c.statusDanger, fontSize: font(10) }}>{failed}</Text></View> : null}
                {unread ? <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}><StatusIndicator state="attention" colors={c} size={10} /><Text style={{ color: c.statusSuccess, fontSize: font(10) }}>{unread}</Text></View> : null}
                {working ? (
                  <View accessible={false} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, height: 16, borderRadius: 8, flexShrink: 0, backgroundColor: `${statusColor(c, "running")}22` }}>
                    <StatusIndicator state="running" colors={c} size={10} />
                    <Text style={{ color: statusColor(c, "running"), fontSize: font(10), fontWeight: "600" }} numberOfLines={1}>
                      {working}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
              <IconButton icon="Plus" label="New bot" onPress={() => openScreen({ screenId: "new-bot" })} c={c} touch={touch} />
              <IconButton icon="ArrowUpRight" label="Open Botwise" onPress={openBots} c={c} touch={touch} />
            </View>
            {folded || chats.length === 0 ? null : (
              <ScrollView ref={scroll} testID="botwise-chat-scroll" accessibilityLabel="Bot chats" nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator style={{ flexGrow: 0, flexShrink: 1, maxHeight: windowHeight * 0.5, ...(viewportHeight !== null ? { height: viewportHeight } : {}) }} contentContainerStyle={{ gap: 2 }}>
                {chats.map((chat) => (
                  <View key={chat.agentId} onLayout={(event) => { const height = event.nativeEvent.layout.height; setRowHeights((previous) => { if (previous[chat.agentId] === height) return previous; const current = Object.fromEntries(chats.filter((row) => previous[row.agentId] !== undefined).map((row) => [row.agentId, previous[row.agentId]])); return { ...current, [chat.agentId]: height }; }); }}>
                  <ChatRow
                    key={chat.agentId}
                    chat={chat}
                    now={now}
                    c={c}
                    theme={theme}
                    openScreen={openScreen}
                    touch={touch}
                    avatarStyles={avatarStyles}
                    muteInactive={preferences.muteInactiveChats}
                    mutedOpacity={preferences.mutedChatOpacity}
                    onOpen={() => openChat(chat)}
                    onOpenBot={() => openScreen({ screenId: "bot", params: { botId: chat.botId } })}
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
  const font = fontScale(theme.fontSize);
  const button = (label: string, onPress: () => void, primary: boolean) => (
    <TipPressable tipColors={tipColors(c)} tooltip={label === "Open chat" ? "Open this chat in its workspace" : "Open the bot's page"} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={(state) => ({ paddingHorizontal: 12, minHeight: 32, justifyContent: "center", borderRadius: 6, borderWidth: 1, borderColor: primary ? c.accent : c.border, backgroundColor: primary ? c.accent : "transparent", opacity: state.pressed ? 0.7 : 1 })}>
      <Text style={{ color: primary ? c.accentForeground : c.foreground, fontSize: font(13) }}>{label}</Text>
    </TipPressable>
  );
  return (
    <View style={{ padding: 24, gap: 12 }}>
      <Text style={{ color: c.foregroundMuted, fontSize: font(13) }}>{canOpen ? "This chat opens in its workspace." : "This app cannot open the chat from here."}</Text>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        {canOpen ? button("Open chat", openChat, true) : null}
        {params.botId ? button("Open bot", openBot, !canOpen) : null}
      </View>
    </View>
  );
}
