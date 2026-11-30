import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { type Bot, listProvidersRpc, MAX_NAME_CHARS, MAX_PURPOSE_CHARS, saveBotRpc } from "../shared/bots";
import { Button, Chip, errorText, Field, type Styles } from "./ui";

// Creates a bot when `bot` is absent (optionally prefilled from a template); edits it otherwise.
export function BotForm({ bot, initial, styles, onSaved, onCancel }: { bot?: Bot; initial?: { name: string; purpose: string; soul: string }; styles: Styles; onSaved(bot: Bot): void; onCancel?(): void }) {
  const listProviders = useRpc(listProvidersRpc);
  const saveBot = useRpc(saveBotRpc);
  const queryClient = useQueryClient();
  const providers = useQuery({ queryKey: ["bots", "providers"], queryFn: () => listProviders({}) });
  const [name, setName] = useState(bot?.name ?? initial?.name ?? "");
  const [purpose, setPurpose] = useState(bot?.purpose ?? initial?.purpose ?? "");
  const [cwd, setCwd] = useState(bot?.cwd ?? "");
  const [provider, setProvider] = useState(bot?.provider ?? "");
  const [model, setModel] = useState(bot?.model ?? "");
  const [modeId, setModeId] = useState<string | null>(bot?.modeId ?? null);
  const save = useMutation({
    mutationFn: () =>
      saveBot({ ...(bot ? { id: bot.id } : {}), ...(!bot && initial ? { soul: initial.soul } : {}), name, purpose, cwd: cwd.trim(), provider, model, modeId, enabled: bot?.enabled ?? true }),
    onSuccess: async ({ bot: saved }) => {
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
      onSaved(saved);
    },
  });
  const options = providers.data?.providers ?? [];
  const selected = options.find((option) => option.id === provider);
  const missing = !name.trim() ? "Add a name." : !cwd.trim() ? "Add a working folder." : !provider ? "Pick an agent." : !model ? "Pick a model." : null;
  const changed = !bot || name !== bot.name || purpose !== bot.purpose || cwd.trim() !== bot.cwd || provider !== bot.provider || model !== bot.model || modeId !== bot.modeId;

  return (
    <View style={[styles.panel, { gap: 18 }]}>
      <Field label="Name" styles={styles} help="Name it for its job, such as PR reviewer.">
        <TextInput accessibilityLabel="Bot name" style={styles.input} value={name} onChangeText={setName} maxLength={MAX_NAME_CHARS} placeholder="PR reviewer" />
      </Field>
      <Field label="What it does" styles={styles} help="One or two sentences. Shown in lists and given to every chat.">
        <TextInput accessibilityLabel="What the bot does" style={[styles.input, { minHeight: 64, textAlignVertical: "top" }]} multiline value={purpose} onChangeText={setPurpose} maxLength={MAX_PURPOSE_CHARS} placeholder="Reviews pull requests in acme/web and reports problems worth fixing" />
      </Field>
      <Field label="Working folder" styles={styles} help="An absolute path on the computer running Paseo. Chats start here.">
        <TextInput accessibilityLabel="Working folder" style={styles.input} value={cwd} onChangeText={setCwd} autoCapitalize="none" autoCorrect={false} placeholder="/Users/you/code/web" />
      </Field>
      <Field label="Agent" styles={styles} error={providers.error ? `Could not load agents: ${errorText(providers.error)}` : null}>
        {providers.isPending ? <Text style={styles.muted}>Loading agents...</Text> : null}
        <View accessibilityRole="radiogroup" style={styles.row}>
          {options.map((option) => (
            <Chip
              key={option.id}
              label={option.label}
              on={option.id === provider}
              disabled={!option.supported}
              styles={styles}
              onPress={() => {
                setProvider(option.id);
                setModel(option.defaultModel ?? "");
                setModeId(null);
              }}
            />
          ))}
        </View>
        {options.filter((option) => option.note).map((option) => (
          <Text key={option.id} style={styles.small}>
            {option.label}: {option.note}
          </Text>
        ))}
      </Field>
      {selected && selected.models.length > 0 ? (
        <Field label="Model" styles={styles}>
          <View accessibilityRole="radiogroup" style={styles.row}>
            {selected.models.map((option) => (
              <Chip key={option.id} label={option.label} on={option.id === model} styles={styles} onPress={() => setModel(option.id)} />
            ))}
          </View>
        </Field>
      ) : null}
      {selected && selected.modes.length > 0 ? (
        <Field label="Permissions" styles={styles} help="For a bot that reads other people's messages (Slack, GitHub, Linear), pick a mode that asks before running commands.">
          <View accessibilityRole="radiogroup" style={styles.row}>
            <Chip label="Agent default" on={modeId === null} styles={styles} onPress={() => setModeId(null)} />
            {selected.modes.map((mode) => (
              <Chip key={mode.id} label={mode.label} on={mode.id === modeId} styles={styles} onPress={() => setModeId(mode.id)} />
            ))}
          </View>
        </Field>
      ) : null}
      {save.error ? <Text style={styles.danger}>{errorText(save.error)}</Text> : null}
      <View style={styles.row}>
        <Button kind="primary" label={save.isPending ? "Saving..." : bot ? (changed ? "Save changes" : "Saved") : "Create bot"} disabled={save.isPending || missing !== null || !changed} hint={missing ?? undefined} styles={styles} onPress={() => save.mutate()} />
        {onCancel ? <Button kind="quiet" label="Cancel" styles={styles} onPress={onCancel} /> : null}
        {missing ? <Text style={styles.muted}>{missing}</Text> : null}
      </View>
    </View>
  );
}
