import { type PluginScreenProps, type PluginSidebarItemProps, useSubscription, useWorkspace, useRpc, useSettings, useAgent, useComposers } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { type BotChat, chatsSubscription, getBotRpc, acknowledgeResultRpc, sidebarSettings } from "../shared/bots";
import { BotAvatar } from "./avatar";
import { chatState, chatTitle, chatTooltip, inactiveChat, modelName, providerName, type RowPlace, shortAge } from "./bot-chats-model";
import { createChatMenu } from "./chat-menu";
import { useChatPreview } from "./chat-preview";
import { providerIcon } from "./provider-icons";
import { liftOutOfRail } from "./rail-lift";
import { TipPressable } from "./tip-pressable";
import { type TooltipColors, useTooltip } from "./tooltip";
import { useStyles } from "./ui";
import { StatusIndicator } from "./status-indicator";
import { conversationState, statusColor } from "./status-model";
import { monochromeColor, monochromeSvg } from "./monochrome";

// "Bots" above the workspaces: the bots' open chats, drawn like Paseo's and Morphise's chat rows. A heading with the open
// count, a "waiting" badge, a fold chevron and a button to Botwise; then three-line rows: status and the chat's name
// with its age, the bot with the bot's latest message, and where it works (branch, workspace, changed
// lines). Chats that need the owner come first. Every control has a tooltip. Nothing is drawn while no bot chat is open.

// Survive the item remounting when the sidebar reorders; reset with the app.
let foldedOnThisDevice = false;
let expandedOnThisDevice = false;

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

function TextButton({ icon, label, spoken, tooltip, onPress, c, touch }: { icon: string; label: string; spoken: string; tooltip: string; onPress(): void; c: Colors; touch: boolean }) {
  const tip = useTooltip(tooltip, tipColors(c));
  return (
    <Pressable ref={tip as never} accessibilityRole="button" accessibilityLabel={spoken} onPress={onPress} style={(state) => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: touch ? 40 : 28, marginHorizontal: 8, paddingHorizontal: 8, borderRadius: 8, backgroundColor: hovered(state) || state.pressed ? c.surface2 : "transparent" })}>
      <View style={{ width: 26, alignItems: "center" }}>
        <Icon name={icon} size={14} color={c.foregroundMuted} />
      </View>
      <Text style={{ color: c.foregroundMuted, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

function ChatRow({ chat, now, c, touch, avatarStyles, muteInactive, mutedOpacity, onOpen, onOpenBot, onMenu }: { chat: BotChat; now: number; c: Colors; touch: boolean; avatarStyles: ReturnType<typeof useStyles>; muteInactive: boolean; mutedOpacity: number; onOpen(): void; onOpenBot(): void; onMenu(): void }) {
  // The row and its "…" button track hover apart: on web, entering the button can end the row's hover, and the button
  // must stay while the pointer is on it.
  const [rowHovered, setRowHovered] = useState(false);
  const [menuHovered, setMenuHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const attention = useAgent(chat.agentId, (agent) => agent.requiresAttention);
  const ownComposers = useComposers({ agentId: chat.agentId });
  const focusedComposers = useComposers({ focused: true });
  const current = ownComposers.some((composer) => focusedComposers.includes(composer));
  const dim = muteInactive && inactiveChat(chat, attention === true) && !current && !focused && !rowHovered && !menuHovered;
  const indicatorColors = c;
  const mutedStyle = { opacity: dim ? mutedOpacity / 100 : 1, ...(Platform.OS === "web" && dim ? { filter: "grayscale(1)" } : {}) };
  if (dim && Platform.OS !== "web") c = { ...c, foreground: monochromeColor(c.foreground), foregroundMuted: monochromeColor(c.foregroundMuted), statusSuccess: monochromeColor(c.statusSuccess), statusDanger: monochromeColor(c.statusDanger) };
  const showMenu = touch || rowHovered || menuHovered;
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
  const indicator = conversationState(chat.status, chat.needsYou);
  const toneColor = statusColor(c, indicator);
  const runtime = [providerName(chat.provider), modelName(chat.model)].filter(Boolean).join(" · ");
  const mark = providerIcon(chat.provider);
  const providerTip = useTooltip(runtime || undefined, tipColors(c));
  const waitingRow = chat.needsYou !== null;
  const meta: ReactNode[] = [];
  if (place?.branch) meta.push(<Meta key="branch" icon="GitBranch" text={place.branch} c={c} />);
  else if (place?.workspace) meta.push(<Meta key="workspace" icon="Folder" text={place.workspace} c={c} />);
  if (place && (place.additions || place.deletions)) {
    meta.push(
      <View key="diff" style={{ flexDirection: "row", gap: 4, flexShrink: 0 }}>
        <Text style={{ color: c.statusSuccess, fontSize: 11 }}>+{place.additions}</Text>
        <Text style={{ color: c.statusDanger, fontSize: 11 }}>−{place.deletions}</Text>
      </View>,
    );
  }
  if (chat.source === "env") meta.push(<Meta key="outside" icon="Radio" text="From outside" c={c} />);
  if (chat.pending > 1) meta.push(<Meta key="pending" icon="Hand" text={`${chat.pending} requests`} c={c} color={c.statusWarning} />);

  return (
    <Pressable
      ref={tip as never}
      accessibilityRole="button"
      accessibilityLabel={`Open ${title}, ${state.text}, ${age === "now" ? "just now" : `${age} ago`}${preview ? `. ${preview}` : ""}`}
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
        borderLeftColor: waitingRow ? c.statusWarning : "transparent",
        backgroundColor: hovered(pressState) || pressState.pressed ? c.surface2 : waitingRow ? `${c.statusWarning}14` : "transparent",
      })}
    >
      {/* The leading column, as in a Paseo chat row: the bot's picture on the title line, the provider's mark under it. */}
      <View style={[{ width: 28, alignItems: "center", gap: 5, paddingTop: 1 }, mutedStyle]}>
        <Pressable ref={botTip as never} accessibilityRole="button" accessibilityLabel={`Open ${chat.botName}'s page`} onPress={onOpenBot} hitSlop={4} style={(state) => ({ borderRadius: 7, opacity: state.pressed ? 0.7 : 1, transform: [{ scale: hovered(state) ? 1.06 : 1 }] })}>
          <BotAvatar avatar={chat.avatar} size={22} styles={avatarStyles} monochrome={dim && Platform.OS !== "web"} />
        </Pressable>
        {mark ? (
          <View ref={providerTip as never} accessible accessibilityLabel={runtime} style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
            <Icon icon={{ svg: dim && Platform.OS !== "web" ? monochromeSvg(mark) : mark }} size={13} color={c.foregroundMuted} />
          </View>
        ) : null}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 18 }}>
          <StatusIndicator state={indicator} colors={indicatorColors} size={12} label={state.text} />
          <Text testID="botwise-chat-title" style={[{ flex: 1, minWidth: 0, color: c.foreground, fontSize: 13, fontWeight: waitingRow ? "600" : "500" }, mutedStyle]} numberOfLines={1}>
            {title}
          </Text>
          {/* The age and the menu button share one slot; both stay mounted so hovering never moves anything. */}
          <View style={[{ flexShrink: 0, minWidth: 24, height: 18, alignItems: "flex-end", justifyContent: "center" }, mutedStyle]}>
            <Text style={{ color: c.foregroundMuted, fontSize: 11, opacity: showMenu ? 0 : 0.75 }} numberOfLines={1}>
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
        <Text style={[{ color: c.foregroundMuted, fontSize: 12 }, mutedStyle]} numberOfLines={1}>
          <Text style={{ color: state.tone === "muted" ? c.foregroundMuted : toneColor, fontWeight: state.tone === "muted" ? "400" : "500" }}>{state.text}</Text>
          {preview ? <Text style={{ opacity: 0.85 }}>{` — ${preview}`}</Text> : !mark && runtime && state.tone === "muted" ? <Text style={{ opacity: 0.7 }}>{` · ${runtime}`}</Text> : null}
        </Text>
        {meta.length ? <View style={[{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 16, overflow: "hidden" }, mutedStyle]}>{meta}</View> : null}
      </View>
    </Pressable>
  );
}

function Meta({ icon, text, c, color }: { icon: string; text: string; c: Colors; color?: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0, flexShrink: 1 }}>
      {/* A fixed box that never shrinks, so a long label beside it cannot squeeze the icon smaller. */}
      <View style={{ width: 12, height: 12, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} size={11} color={color ?? c.foregroundMuted} />
      </View>
      <Text style={{ color: color ?? c.foregroundMuted, fontSize: 11, opacity: color ? 1 : 0.85, flexShrink: 1 }} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

export function BotChatsSection({ theme, layout, openScreen, openPopover }: PluginSidebarItemProps) {
  const settings = useSettings(sidebarSettings);
  const preferences = settings.status === "ready" ? settings.values : sidebarSettings.schema.parse({});
  const count = preferences.chatCount;
  const { height: windowHeight } = useWindowDimensions();
  const [rowHeights, setRowHeights] = useState<Record<string, number>>({});
  const scroll = useRef<ScrollView>(null);
  const [chats, setChats] = useState<BotChat[]>([]);
  const [total, setTotal] = useState(0);
  useSubscription(chatsSubscription, { sort: preferences.chatSort, activity: preferences.chatActivity }, (event) => {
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
  const shown = expanded ? chats : chats.slice(0, count);
  const collapsedRows = chats.slice(0, count);
  const collapsedHeight = collapsedRows.every((chat) => rowHeights[chat.agentId] !== undefined) ? collapsedRows.reduce((sum, chat) => sum + rowHeights[chat.agentId], 0) + Math.max(0, collapsedRows.length - 1) * 2 : null;
  useEffect(() => { setExpanded(false); expandedOnThisDevice = false; scroll.current?.scrollTo({ y: 0, animated: false }); }, [count, preferences.chatSort, preferences.chatActivity]);
  const waiting = chats.filter((chat) => chat.needsYou).length;
  const working = chats.filter((chat) => chat.status === "running" || chat.status === "initializing").length;
  const toggleFold = () => {
    foldedOnThisDevice = !folded;
    setFolded(!folded);
  };
  const toggleMore = (next: boolean) => {
    scroll.current?.scrollTo({ y: 0, animated: false });
    expandedOnThisDevice = next;
    setExpanded(next);
  };
  const openChat = (chat: BotChat) => openScreen({ screenId: "open-chat", params: { agentId: chat.agentId, botId: chat.botId } });
  const openBots = () => openScreen({ screenId: "bots" });
  const summary = [`${total} open ${total === 1 ? "chat" : "chats"}`, waiting ? `${waiting} waiting for you` : "", working ? `${working} working` : ""].filter(Boolean).join(", ");
  const headingTip = useTooltip(`${folded ? "Show" : "Hide"} your bots' chats · ${summary}`, tipColors(c));

  // The anchor always exists, so the web rail step has a fixed place to return the section to.
  return (
    <View ref={anchor} collapsable={false} {...(Platform.OS === "web" ? { dataSet: { botwiseAnchor: "" }, style: { display: "contents" } as never } : {})}>
      <View ref={body} collapsable={false} testID="botwise-bot-chats">
        {chats.length === 0 && preferences.chatActivity === "all" ? null : (
          <View style={{ paddingBottom: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 2, height: touch ? 44 : 32, flexShrink: 0, paddingHorizontal: 8, marginTop: 4 }}>
              <Pressable
                ref={headingTip as never}
                accessibilityRole="button"
                accessibilityState={{ expanded: !folded }}
                accessibilityLabel={`${folded ? "Show" : "Hide"} Bots. ${summary}`}
                onPress={toggleFold}
                style={(state) => ({ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, height: touch ? 44 : 32, paddingHorizontal: 8, borderRadius: 6, backgroundColor: hovered(state) ? c.surface2 : "transparent" })}
              >
                <View accessible={false}>
                  <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={12} color={c.foregroundMuted} />
                </View>
                <Text style={{ color: c.foregroundMuted, fontSize: 12, fontWeight: "600", letterSpacing: 0.2, flexShrink: 0 }} numberOfLines={1}>
                  Bots
                </Text>
                {total > 0 ? <View testID="botwise-chat-count" style={{ minWidth: 18, height: 16, paddingHorizontal: 5, borderRadius: 8, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: c.foregroundMuted, fontSize: 10, fontWeight: "600" }}>{total}</Text>
                </View> : null}
                {waiting ? (
                  <View accessible={false} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, height: 16, borderRadius: 8, flexShrink: 1, minWidth: 0, backgroundColor: `${c.statusWarning}22` }}>
                    <StatusIndicator state="needs_input" colors={c} size={10} />
                    <Text style={{ color: c.statusWarning, fontSize: 10, fontWeight: "600" }} numberOfLines={1}>
                      {waiting} waiting
                    </Text>
                  </View>
                ) : null}
                {working ? (
                  <View accessible={false} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, height: 16, borderRadius: 8, flexShrink: 0, backgroundColor: `${c.accent}22` }}>
                    <StatusIndicator state="running" colors={c} size={10} />
                    <Text style={{ color: c.accent, fontSize: 10, fontWeight: "600" }} numberOfLines={1}>
                      {working}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
              <IconButton icon="Plus" label="New bot" onPress={() => openScreen({ screenId: "new-bot" })} c={c} touch={touch} />
              <IconButton icon="ArrowUpRight" label="Open Botwise" onPress={openBots} c={c} touch={touch} />
            </View>
            {folded ? null : (
              <ScrollView ref={scroll} testID="botwise-chat-scroll" nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator style={{ flexGrow: 0, flexShrink: 1, maxHeight: windowHeight * 0.4, ...(expanded && collapsedHeight !== null ? { height: collapsedHeight } : {}) }} contentContainerStyle={{ gap: 2 }}>
                {shown.length === 0 ? <Text style={{ color: c.foregroundMuted, fontSize: 12, padding: 16 }}>No chats active in this time window.</Text> : null}
                {shown.map((chat) => (
                  <View key={chat.agentId} onLayout={(event) => { const height = event.nativeEvent.layout.height; setRowHeights((previous) => { if (previous[chat.agentId] === height) return previous; const current = Object.fromEntries(chats.filter((row) => previous[row.agentId] !== undefined).map((row) => [row.agentId, previous[row.agentId]])); return { ...current, [chat.agentId]: height }; }); }}>
                  <ChatRow
                    key={chat.agentId}
                    chat={chat}
                    now={now}
                    c={c}
                    touch={touch}
                    avatarStyles={avatarStyles}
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
            {!folded && shown.length < chats.length ? <TextButton icon="ChevronDown" label={`Show more · ${chats.length - shown.length}`} spoken={`Show ${chats.length - shown.length} more chats`} tooltip={`Show ${chats.length - shown.length} more chats`} onPress={() => toggleMore(true)} c={c} touch={touch} /> : null}
            {!folded && expanded && chats.length > count ? <TextButton icon="ChevronUp" label="Show less" spoken="Show fewer chats" tooltip={`Show only the first ${count}`} onPress={() => toggleMore(false)} c={c} touch={touch} /> : null}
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
