import { type PluginSurfaceProps, useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSelect } from "@getpaseo/plugin/client/ui";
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
      </SettingsCard>
      {!ready ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>Loading settings...</Text> : null}
    </SettingsSection>
  );
}
