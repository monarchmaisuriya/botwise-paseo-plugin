import { type PluginSurfaceProps, useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { type SidebarMode, sidebarSettings } from "../shared/bots";

export const SIDEBAR_MODES: ReadonlyArray<{ value: SidebarMode; label: string }> = [
  { value: "needs-you", label: "Only bots that need you" },
  { value: "all", label: "All bots" },
];

// The saved choice, and a setter that saves against the revision on screen. Loading and unreadable settings
// fall back to the default for display, without saving it.
export function useSidebarMode(): { mode: SidebarMode; setMode(mode: SidebarMode): Promise<boolean>; ready: boolean; saveError: string | null } {
  const settings = useSettings(sidebarSettings);
  const ready = settings.status === "ready";
  return {
    mode: ready ? settings.values.show : "needs-you",
    ready,
    saveError: settings.saveError,
    setMode: (show) => (settings.status === "ready" ? settings.save({ ...settings.values, show }, settings.revision) : Promise.resolve(false)),
  };
}

export function SidebarSettingsScreen({ theme }: PluginSurfaceProps) {
  const { mode, setMode, ready, saveError } = useSidebarMode();
  const settings = useSettings(sidebarSettings);
  const values = settings.status === "ready" ? settings.values : sidebarSettings.schema.parse({});
  const save = (patch: Partial<typeof values>) => { if (settings.status === "ready") void settings.save({ ...settings.values, ...patch }, settings.revision); };
  return (
    <SettingsSection title="Sidebar">
      <SettingsCard>
        <SettingsSelect
          label="Bots in the sidebar"
          hint="Saved on this device. With All bots, bots that need you are listed first."
          value={mode}
          options={SIDEBAR_MODES}
          disabled={!ready}
          error={saveError}
          onValueChange={(value) => void setMode(value)}
        />
        <SettingsSelect label="Chat viewport rows" hint="Height in chat rows, capped to fit the window. All available chats scroll immediately. Saved on this device." value={String(values.chatCount)} options={Array.from({ length: 10 }, (_, index) => ({ value: String(index + 1), label: String(index + 1) }))} disabled={settings.status !== "ready"} error={settings.saveError} onValueChange={(value) => save({ chatCount: Number(value) })} />
        <SettingsSelect label="Chat sort order" value={values.chatSort} options={[{ value: "attention", label: "Needs attention first" }, { value: "recent", label: "Most recent first" }]} disabled={settings.status !== "ready"} onValueChange={(chatSort) => save({ chatSort })} />
        <SettingsSwitch label="Mute inactive chats" hint="Make settled chat content monochrome at your chosen opacity. State indicators keep their colors. Working, starting, approvals, errors and unread chats stay bright. Hover or keyboard focus restores color and opacity. Reduces contrast; does not mute notifications." value={values.muteInactiveChats} disabled={settings.status !== "ready"} onValueChange={(muteInactiveChats) => save({ muteInactiveChats })} />
        <SettingsSelect label="Muted chat opacity" hint="Saved on this device. Default: 75%. At 100%, inactive chats are monochrome without fading." value={String(values.mutedChatOpacity)} options={Array.from({ length: 16 }, (_, index) => ({ value: String(25 + index * 5), label: `${25 + index * 5}%` }))} disabled={settings.status !== "ready" || !values.muteInactiveChats} onValueChange={(value) => save({ mutedChatOpacity: Number(value) })} />
        <SettingsSelect label="Last active" hint="Older chats are hidden here, not archived. This also filters old approvals; find all chats in Botwise." value={values.chatActivity} options={[{ value: "all", label: "All time" }, { value: "24h", label: "Last 24 hours" }, { value: "48h", label: "Last 48 hours" }, { value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" }]} disabled={settings.status !== "ready"} onValueChange={(chatActivity) => save({ chatActivity })} />
      </SettingsCard>
      {!ready ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>Loading settings…</Text> : null}
    </SettingsSection>
  );
}
