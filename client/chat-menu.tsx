import { type PluginPopoverProps, useRpc } from "@getpaseo/plugin/client";
import { copyText, Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { archiveChatRpc, type BotChat, chatPrefsRpc } from "../shared/bots";
import { type ChatMenuAction as Action, chatMenuActions, chatTitle } from "./bot-chats-model";
import { useTooltip } from "./tooltip";
import { fontScale } from "./font-scale";

const hovered = (state: object) => Boolean((state as { hovered?: boolean }).hovered);

function MenuItem({ action, theme, onDone, busy }: { action: Action; theme: PluginPopoverProps["theme"]; onDone(): void; busy: boolean }) {
  const c = theme.colors;
  const font = fontScale(theme.fontSize);
  const tip = useTooltip(action.hint, { background: c.surface1, foreground: c.foreground, border: c.border }, "right");
  const color = action.danger ? c.statusDanger : c.foreground;
  return (
    <Pressable
      ref={tip as never}
      accessibilityRole="menuitem"
      accessibilityLabel={action.label}
      accessibilityHint={action.hint}
      disabled={busy}
      onPress={() => {
        void Promise.resolve(action.run()).then(onDone, () => undefined);
      }}
      style={(state) => ({ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 32, paddingHorizontal: 10, borderRadius: 6, opacity: busy ? 0.5 : 1, backgroundColor: hovered(state) || state.pressed ? c.surface2 : "transparent" })}
    >
      <Icon name={action.icon} size={14} color={action.danger ? c.statusDanger : c.foregroundMuted} />
      <Text style={{ color, fontSize: font(13) }} numberOfLines={1}>
        {action.label}
      </Text>
    </Pressable>
  );
}

// Actions are independent of the floating surface so the row owns its anchor and lifetime.
export function ChatMenu({ chat, openChat, theme, close, openScreen }: Pick<PluginPopoverProps, "theme" | "close" | "openScreen"> & { chat: BotChat; openChat(): void }) {
    const archiveChat = useRpc(archiveChatRpc);
    const setPrefs = useRpc(chatPrefsRpc);
    const toast = useToast();
    const [busy, setBusy] = useState(false);
    const [naming, setNaming] = useState<string | null>(null);
    const saveName = async () => {
      setBusy(true);
      try {
        await setPrefs({ agentId: chat.agentId, title: naming ?? "", ...(chat.automationId ? { runIds: chat.runIds } : {}) });
        toast.show(naming?.trim() ? `Renamed to “${naming.trim()}”` : "Original name restored", { variant: "success" });
        close();
      } catch (error) {
        toast.show(`Couldn't rename: ${error instanceof Error ? error.message : String(error)}`, { variant: "error" });
      } finally {
        setBusy(false);
      }
    };
    const c = theme.colors;
    const font = fontScale(theme.fontSize);
    const actions = chatMenuActions(chat, {
      openChat,
      openAgent: (agentId) => openScreen({ screenId: "open-chat", params: { agentId, botId: chat.botId } }),
      openScreen,
      copy: (text, what) =>
        void copyText(text).then(
          () => toast.show(`${what} copied`, { variant: "success" }),
          (error: unknown) => toast.show(`Couldn't copy: ${error instanceof Error ? error.message : String(error)}`, { variant: "error" }),
        ),
      pin: async (pinned) => {
        try {
          await setPrefs({ agentId: chat.agentId, pinned, ...(chat.automationId ? { runIds: chat.runIds } : {}) });
        } catch (error) {
          toast.show(`Couldn't ${pinned ? "pin" : "unpin"}: ${error instanceof Error ? error.message : String(error)}`, { variant: "error" });
          throw error;
        }
      },
      rename: () => setNaming(chatTitle(chat)),
      archive: async () => {
        setBusy(true);
        try {
          await archiveChat({ agentId: chat.agentId });
          toast.show(`Archived “${chatTitle(chat)}”`, { variant: "success" });
        } catch (error) {
          toast.show(`Couldn't archive: ${error instanceof Error ? error.message : String(error)}`, { variant: "error" });
          throw error;
        } finally {
          setBusy(false);
        }
      },
    });
    const [first, ...rest] = actions;
    const danger = rest.filter((action) => action.danger);
    const normal = rest.filter((action) => !action.danger);
    const line = <View style={{ height: 1, backgroundColor: c.border, marginVertical: 4, marginHorizontal: 6 }} />;
    if (naming !== null) {
      return (
        <View style={{ minWidth: 260, padding: 8, gap: 8 }}>
          <Text style={{ color: c.foregroundMuted, fontSize: font(11) }}>Rename · empty restores the original name</Text>
          <TextInput accessibilityLabel="Chat name" autoFocus value={naming} maxLength={120} onChangeText={setNaming} onSubmitEditing={() => void saveName()} style={{ borderWidth: 1, borderColor: c.border, borderRadius: 6, paddingHorizontal: 8, minHeight: 32, color: c.foreground, fontSize: font(13) }} />
          <View style={{ flexDirection: "row", gap: 6, justifyContent: "flex-end" }}>
            <Pressable accessibilityRole="button" onPress={() => setNaming(null)} style={{ paddingHorizontal: 10, minHeight: 28, justifyContent: "center" }}><Text style={{ color: c.foregroundMuted, fontSize: font(13) }}>Cancel</Text></Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void saveName()} style={{ paddingHorizontal: 10, minHeight: 28, justifyContent: "center", borderRadius: 6, backgroundColor: c.accent, opacity: busy ? 0.5 : 1 }}><Text style={{ color: c.accentForeground, fontSize: font(13) }}>{busy ? "Saving…" : "Save"}</Text></Pressable>
          </View>
        </View>
      );
    }
    return (
      <View accessibilityRole="menu" style={{ minWidth: 220, padding: 4 }}>
        <Text style={{ color: c.foregroundMuted, fontSize: font(11), paddingHorizontal: 10, paddingTop: 4, paddingBottom: 6 }} numberOfLines={1}>
          {chat.botName} · {chatTitle(chat)}
        </Text>
        <MenuItem action={first} theme={theme} onDone={close} busy={busy} />
        {normal.map((action) => (
          <MenuItem key={action.id} action={action} theme={theme} onDone={close} busy={busy} />
        ))}
        {line}
        {danger.map((action) => (
          <MenuItem key={action.id} action={action} theme={theme} onDone={close} busy={busy} />
        ))}
      </View>
    );
}
