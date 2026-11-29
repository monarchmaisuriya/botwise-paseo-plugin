import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { type Bot, listProvidersRpc, MAX_NAME_CHARS, MAX_PURPOSE_CHARS, saveBotRpc } from "../shared/bots";
import { Button, Chip, errorText, Field, type Styles } from "./ui";

// Creates a bot when `bot` is absent; edits it otherwise.
export function BotForm({ bot, styles, onSaved, onCancel }: { bot?: Bot; styles: Styles; onSaved(bot: Bot): void; onCancel(): void }) {
  const listProviders = useRpc(listProvidersRpc);
  const saveBot = useRpc(saveBotRpc);
  const queryClient = useQueryClient();
  const providers = useQuery({ queryKey: ["bots", "providers"], queryFn: () => listProviders({}) });
  const [name, setName] = useState(bot?.name ?? "");
  const [purpose, setPurpose] = useState(bot?.purpose ?? "");
  const [cwd, setCwd] = useState(bot?.cwd ?? "");
  const [provider, setProvider] = useState(bot?.provider ?? "");
  const [model, setModel] = useState(bot?.model ?? "");
  const [modeId, setModeId] = useState<string | null>(bot?.modeId ?? null);
  const save = useMutation({
    mutationFn: () => saveBot({ ...(bot ? { id: bot.id } : {}), name, purpose, cwd: cwd.trim(), provider, model, modeId, enabled: bot?.enabled ?? true }),
    onSuccess: async ({ bot: saved }) => {
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
      onSaved(saved);
    },
  });
  const options = providers.data?.providers ?? [];
  const selected = options.find((option) => option.id === provider);
  const missing = !name.trim() ? "Add a name." : !cwd.trim() ? "Add a working folder." : !provider ? "Pick an agent." : !model ? "Pick a model." : null;

  return (
    <View style={[styles.card, { gap: 14 }]}>
      <Text style={styles.section}>{bot ? `Edit ${bot.name}` : "New bot"}</Text>
      <Field label="Name" styles={styles}>
        <TextInput accessibilityLabel="Bot name" style={styles.input} value={name} onChangeText={setName} maxLength={MAX_NAME_CHARS} placeholder="Scout" />
      </Field>
      <Field label="What it is for" styles={styles}>
        <TextInput accessibilityLabel="What the bot is for" style={[styles.input, { minHeight: 64, textAlignVertical: "top" }]} multiline value={purpose} onChangeText={setPurpose} maxLength={MAX_PURPOSE_CHARS} placeholder="Investigates bug reports in acme/web and proposes fixes" />
      </Field>
      <Field label="Working folder on this computer" styles={styles}>
        <TextInput accessibilityLabel="Working folder" style={styles.input} value={cwd} onChangeText={setCwd} autoCapitalize="none" autoCorrect={false} placeholder="/Users/you/code/web" />
      </Field>
      <Field label="Agent" styles={styles} error={providers.error ? `Could not load providers: ${errorText(providers.error)}` : null}>
        {providers.isPending ? <Text style={styles.muted}>Loading providers...</Text> : null}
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
          <Text key={option.id} style={styles.muted}>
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
        <Field label="Permission mode" styles={styles}>
          <View accessibilityRole="radiogroup" style={styles.row}>
            <Chip label="Provider default" on={modeId === null} styles={styles} onPress={() => setModeId(null)} />
            {selected.modes.map((mode) => (
              <Chip key={mode.id} label={mode.label} on={mode.id === modeId} styles={styles} onPress={() => setModeId(mode.id)} />
            ))}
          </View>
          <Text style={styles.muted}>For a bot that reads messages from other people, pick a mode that asks before running commands.</Text>
        </Field>
      ) : null}
      {save.error ? <Text style={styles.danger}>{errorText(save.error)}</Text> : null}
      <View style={styles.row}>
        <Button kind="primary" label={save.isPending ? "Saving..." : bot ? "Save" : "Create bot"} disabled={save.isPending || missing !== null} hint={missing ?? undefined} styles={styles} onPress={() => save.mutate()} />
        <Button label="Cancel" styles={styles} onPress={onCancel} />
        {missing ? <Text style={styles.muted}>{missing}</Text> : null}
      </View>
    </View>
  );
}
