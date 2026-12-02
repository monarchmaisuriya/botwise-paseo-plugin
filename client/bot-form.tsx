import { useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { SettingsSwitch, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { providerControlsRpc } from "../shared/bots";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect, useRef } from "react";
import { Text, TextInput, View } from "react-native";
import { type Bot, type BotAvatar, createFromTemplateRpc, DEFAULT_AVATAR_COLOR, DEFAULT_MASCOT, listProvidersRpc, MAX_NAME_CHARS, MAX_PURPOSE_CHARS, saveBotRpc } from "../shared/bots";
import type { BotTemplate } from "../shared/templates";
import { BotAvatar as Avatar, PicturePicker, templateAvatar } from "./avatar";
import { Button, errorText, Field, type Styles, Tip } from "./ui";

// New-bot form: picture and name, "Who it is and what it does", then where it runs with Change. Editing
// a bot uses the same form with the run settings open.
export function BotForm({ bot, template, styles, onSaved, onCancel }: { bot?: Bot; template?: BotTemplate; styles: Styles; onSaved(bot: Bot): void; onCancel?(): void }) {
  const listProviders = useRpc(listProvidersRpc);
  const saveBot = useRpc(saveBotRpc);
  const fromTemplate = useRpc(createFromTemplateRpc);
  const queryClient = useQueryClient();
  const providers = useQuery({ queryKey: ["bots", "providers"], queryFn: () => listProviders({}) });
  const [name, setName] = useState(bot?.name ?? template?.name ?? "");
  const [baseline, setBaseline] = useState(bot?.updatedAt);
  const profileSignature = JSON.stringify(bot ? { name: bot.name, purpose: bot.purpose, avatar: bot.avatar, provider: bot.provider, model: bot.model, modeId: bot.modeId, thinkingOptionId: bot.thinkingOptionId, providerOptions: bot.providerOptions, delegationNote: bot.delegationNote, cwd: bot.cwd } : null);
  const savedSignature = useRef(profileSignature);
  useEffect(() => {
    if (profileSignature === savedSignature.current) setBaseline(bot?.updatedAt);
  }, [profileSignature, bot?.updatedAt]);
  const [purpose, setPurpose] = useState(bot?.purpose ?? template?.line ?? "");
  const [avatar, setAvatar] = useState<BotAvatar>(bot?.avatar ?? (template ? templateAvatar(template) : { mascot: DEFAULT_MASCOT, color: DEFAULT_AVATAR_COLOR }));
  const [picking, setPicking] = useState(false);
  const [cwd, setCwd] = useState(bot && !bot.cwd.endsWith(`/bots/${bot.id}/home`) ? bot.cwd : "");
  const [provider, setProvider] = useState(bot?.provider ?? "");
  const [model, setModel] = useState(bot?.model ?? "");
  const [modeId, setModeId] = useState<string | null>(bot?.modeId ?? null);
  const [thinkingOptionId, setThinking] = useState<string | null>(bot?.thinkingOptionId ?? null);
  const [providerOptions, setOptions] = useState<Record<string, string | boolean>>(bot?.providerOptions ?? {});
  const [delegationNote, setDelegationNote] = useState(bot?.delegationNote ?? "");
  const [changing, setChanging] = useState(false);
  const options = providers.data?.providers ?? [];
  // A new bot starts on the first supported agent and its default model, so Create works with just a name.
  const firstUsable = options.find((option) => option.supported && option.note === null) ?? options.find((option) => option.supported);
  const chosenProvider = provider || firstUsable?.id || "";
  const selected = options.find((option) => option.id === chosenProvider);
  const chosenModel = model || selected?.defaultModel || "";
  const controlsRpc = useRpc(providerControlsRpc);
  const controls = useQuery({ queryKey: ["bots", "controls", chosenProvider, chosenModel, modeId, thinkingOptionId, cwd], queryFn: () => controlsRpc({ provider: chosenProvider, model: chosenModel, modeId, thinkingOptionId, cwd: cwd.trim() || bot?.cwd || "." }), enabled: Boolean(chosenProvider && chosenModel && changing) });
  const thinking = selected?.models.find((option) => option.id === chosenModel)?.thinkingOptions ?? [];
  const modelLabel = selected?.models.find((option) => option.id === chosenModel)?.label ?? chosenModel;
  const modeLabel = modeId ? (selected?.modes.find((mode) => mode.id === modeId)?.label ?? modeId) : "Same as chats";

  const save = useMutation({
    mutationFn: async () => {
      const input = { name: name.trim(), purpose: purpose.trim(), provider: chosenProvider, model: chosenModel, modeId, thinkingOptionId, providerOptions, delegationNote, avatar, ...(cwd.trim() ? { cwd: cwd.trim() } : {}) };
      if (!bot && template) return (await fromTemplate({ templateId: template.id, ...input })).bot;
      return (await saveBot({ ...(bot ? { id: bot.id, expectedUpdatedAt: baseline } : {}), ...input, enabled: bot?.enabled ?? true })).bot;
    },
    onSuccess: async (saved) => {
      setBaseline(saved.updatedAt);
      savedSignature.current = JSON.stringify({ name: saved.name, purpose: saved.purpose, avatar: saved.avatar, provider: saved.provider, model: saved.model, modeId: saved.modeId, thinkingOptionId: saved.thinkingOptionId, providerOptions: saved.providerOptions, delegationNote: saved.delegationNote, cwd: saved.cwd });
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
      onSaved(saved);
    },
  });
  const missing = !name.trim() ? "Add a name" : providers.isPending ? "Finding agents…" : !chosenProvider ? "No agents" : !chosenModel ? "Pick a model" : null;
  const changed = !bot || name !== bot.name || purpose !== bot.purpose || chosenProvider !== bot.provider || chosenModel !== bot.model || modeId !== bot.modeId || thinkingOptionId !== bot.thinkingOptionId || JSON.stringify(providerOptions) !== JSON.stringify(bot.providerOptions) || delegationNote !== bot.delegationNote || avatar.mascot !== bot.avatar.mascot || avatar.color !== bot.avatar.color || (cwd.trim() || bot.cwd) !== bot.cwd;
  const c = styles.colors;

  return (
    <View style={{ gap: 20 }}>
      <View style={{ flexDirection: "row", gap: 14, alignItems: "flex-end" }}>
        <Tip styles={styles} hoverFill={false} tooltip={picking ? "Hide pictures" : "Change picture and colour"} accessibilityRole="button" accessibilityLabel="Change picture" accessibilityState={{ expanded: picking }} onPress={() => setPicking(!picking)} style={(state) => ({ borderRadius: 18, opacity: state.hovered ? 0.9 : 1 })}>
          <Avatar avatar={avatar} size={64} styles={styles} />
          {/* A pencil badge, so the picture reads as something to press. */}
          <View style={{ position: "absolute", right: -4, bottom: -4, width: 22, height: 22, borderRadius: 11, backgroundColor: c.surface2, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center" }}>
            <Icon name={picking ? "ChevronUp" : "Pencil"} size={11} color={c.foreground} />
          </View>
        </Tip>
        <View style={{ flex: 1 }}>
          <Field label="Name" styles={styles}>
            <TextInput accessibilityLabel="Bot name" style={styles.input} value={name} onChangeText={setName} maxLength={MAX_NAME_CHARS} placeholder="Scout" />
          </Field>
        </View>
      </View>
      {picking ? <PicturePicker value={avatar} onChange={setAvatar} styles={styles} /> : null}
      <Field label="Identity" styles={styles} help={bot ? undefined : "Optional. You can also tell it in its first chat."}>
        <TextInput accessibilityLabel="Who it is and what it does" style={[styles.input, { minHeight: 64, textAlignVertical: "top" }]} multiline value={purpose} onChangeText={setPurpose} maxLength={MAX_PURPOSE_CHARS} placeholder="Who it is and what it does" />
      </Field>

        <View style={[styles.spread, { borderTopWidth: 1, borderColor: c.border, paddingTop: 14 }]}>
          {providers.error ? (
            <Text style={[styles.danger, { flexShrink: 1 }]} numberOfLines={2}>
              Couldn't load agents: {errorText(providers.error)}
            </Text>
          ) : (
            <Text style={[styles.muted, { flexShrink: 1 }]} numberOfLines={2}>
              {selected?.label ?? "…"} · {modelLabel || "…"}
            </Text>
          )}
          <Button kind="quiet" size="small" label={changing ? "Hide settings" : "Model & behavior"} icon={changing ? "ChevronUp" : "Settings2"} styles={styles} onPress={() => setChanging(!changing)} />
        </View>
      {changing ? (
        <View style={{ gap: 16, borderTopWidth: 1, borderColor: c.border, paddingTop: 14 }}>
          <View style={{ gap: 6 }}>
            {providers.isPending ? <Text style={styles.muted}>Finding agents…</Text> : null}
            <SettingsSelect label="Provider" value={chosenProvider} options={options.filter((option) => option.supported).map((option) => ({ value: option.id, label: option.label }))} onValueChange={(value) => { const option = options.find((option) => option.id === value); setProvider(value); setModel(option?.defaultModel ?? ""); setModeId(null); setThinking(null); setOptions({}); }} />
            {selected?.note ? <Text style={styles.small}>{selected.note}</Text> : null}
          </View>
          {selected && selected.models.length > 0 ? (
            <SettingsSelect label="Model" value={chosenModel} options={selected.models.map((option) => ({ value: option.id, label: option.label }))} onValueChange={(value) => { setModel(value); setThinking(null); setOptions({}); }} />
          ) : null}
          {selected && selected.modes.length > 0 ? (
            <View style={{ gap: 6 }}>
              <SettingsSelect label="Permission mode" value={modeId ?? ""} options={[{ value: "", label: "Provider default" }, ...selected.modes.map((mode) => ({ value: mode.id, label: mode.label }))]} onValueChange={(value) => setModeId(value || null)} />
              <Text style={styles.small}>Connector chats keep their own approval mode.</Text>
            </View>
          ) : null}
          <Field label="Working folder" styles={styles} help={`Optional. Where its chats start. Empty: its own folder${bot ? "" : ", made when you create it"}.`}>
            <TextInput accessibilityLabel="Working folder" style={styles.input} value={cwd} onChangeText={setCwd} autoCapitalize="none" autoCorrect={false} placeholder="Its own folder" />
          </Field>
          {thinking.length ? <SettingsSelect label="Thinking level" value={thinkingOptionId ?? ""} options={[{ value: "", label: "Provider default" }, ...thinking.map((option) => ({ value: option.id, label: option.label }))]} onValueChange={(value) => { setThinking(value || null); setOptions({}); }} /> : null}
          {controls.data?.controls.map((control) => control.type === "toggle" ? <SettingsSwitch key={control.key} label={control.label} value={providerOptions[control.key] === true} onValueChange={(value) => setOptions({ ...providerOptions, [control.key]: value })} /> : <SettingsSelect key={control.key} label={control.label} value={typeof providerOptions[control.key] === "string" ? providerOptions[control.key] as string : ""} options={[{ value: "", label: "Provider default" }, ...control.choices]} onValueChange={(value) => { const next = { ...providerOptions }; if (value) next[control.key] = value; else delete next[control.key]; setOptions(next); }} />)}
          {controls.error ? <Text style={styles.danger}>Could not load provider controls: {errorText(controls.error)}</Text> : null}
          <Field label="Delegation note" styles={styles} help="What other bots should ask this bot to do. New chats use saved model settings; existing chats keep theirs.">
            <TextInput accessibilityLabel="Delegation note" style={styles.input} value={delegationNote} onChangeText={setDelegationNote} maxLength={240} placeholder="Checks release readiness and reports blockers" />
          </Field>
          {!bot ? <Text style={styles.small}>Permissions: {modeLabel}</Text> : null}
        </View>
      ) : null}

      {template && !bot ? (
        <Text style={styles.small}>
          Comes with {template.skills.length ? `${template.skills.length} skill${template.skills.length === 1 ? "" : "s"}` : "no skills"}
          {template.schedules.length ? ` and ${template.schedules.length} schedule${template.schedules.length === 1 ? "" : "s"}, turned off until you turn them on` : ""}.
        </Text>
      ) : null}
      {save.error ? <Text style={styles.danger}>{errorText(save.error)}</Text> : null}
      <View style={styles.row}>
        <Button kind="primary" label={save.isPending ? (bot ? "Saving…" : "Creating…") : bot ? (changed ? "Save changes" : "Saved") : "Create"} disabled={save.isPending || missing !== null || !changed} hint={missing ?? undefined} styles={styles} onPress={() => save.mutate()} />
        {onCancel ? <Button kind="quiet" label="Cancel" styles={styles} onPress={onCancel} /> : null}
        {missing && name.trim() ? <Text style={styles.small}>{missing}</Text> : null}
        {!bot ? <Text style={styles.small}>Nothing is created until you select Create.</Text> : null}
      </View>
    </View>
  );
}
