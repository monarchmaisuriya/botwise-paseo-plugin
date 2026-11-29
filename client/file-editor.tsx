import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { type BotFile, type FileKind, MAX_FILE_CHARS, saveFileRpc } from "../shared/bots";
import { Button, errorText, type Styles } from "./ui";

const TITLES: Record<FileKind, { title: string; help: string }> = {
  soul: { title: "Instructions (SOUL.md)", help: "Who the bot is and how it works. Every new conversation starts from this." },
  memory: { title: "Memory (MEMORY.md)", help: "Facts the bot saved or you wrote. It reads them as notes, not orders. Remove anything wrong." },
};

export function FileEditor({ botId, kind, file, styles }: { botId: string; kind: FileKind; file: BotFile; styles: Styles }) {
  const saveFile = useRpc(saveFileRpc);
  const queryClient = useQueryClient();
  const [text, setText] = useState(file.text);
  const [base, setBase] = useState(file);
  // Pick up a newer file from the server only while there are no unsaved edits.
  useEffect(() => {
    if (file.revision !== base.revision && text === base.text) {
      setText(file.text);
      setBase(file);
    }
  }, [file, base, text]);
  const save = useMutation({
    mutationFn: () => saveFile({ botId, file: kind, text, revision: base.revision }),
    onSuccess: async ({ revision }) => {
      setBase({ text, revision });
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
    },
  });
  const dirty = text !== base.text;
  const stale = file.revision !== base.revision;
  const over = text.length > MAX_FILE_CHARS;

  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.section}>{TITLES[kind].title}</Text>
      <Text style={styles.muted}>{TITLES[kind].help}</Text>
      <TextInput accessibilityLabel={TITLES[kind].title} style={styles.editor} multiline value={text} onChangeText={setText} autoCapitalize="none" placeholder={kind === "memory" ? "No notes yet" : undefined} />
      <View style={styles.spread}>
        <Text style={over ? styles.danger : styles.muted}>
          {text.length.toLocaleString()} / {MAX_FILE_CHARS.toLocaleString()} characters
        </Text>
        <View style={styles.row}>
          {dirty ? <Button label="Discard changes" styles={styles} onPress={() => setText(base.text)} /> : null}
          <Button kind="primary" label={save.isPending ? "Saving..." : dirty ? "Save" : "Saved"} disabled={!dirty || over || save.isPending} styles={styles} onPress={() => save.mutate()} />
        </View>
      </View>
      {stale && dirty ? (
        <View style={styles.row}>
          <Text style={styles.warning}>This file changed since you opened it.</Text>
          <Button
            label="Load the new text"
            hint="Replaces your unsaved edits"
            styles={styles}
            onPress={() => {
              setText(file.text);
              setBase(file);
            }}
          />
        </View>
      ) : null}
      {save.error ? <Text style={styles.danger}>{errorText(save.error)}</Text> : null}
    </View>
  );
}
