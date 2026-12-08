import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { type BotFile, type FileKind, fileHistoryRpc, fileVersionRpc, MAX_FILE_CHARS, saveFileRpc } from "../shared/bots";
import { Button, errorText, relativeTime, Section, type Styles } from "./ui";

const TEXT: Record<FileKind, { title: string; file: string; help: string; empty: string }> = {
  soul: { title: "Instructions", file: "SOUL.md", help: "What the bot does and how. Every chat starts from this; open chats pick up changes when they reopen.", empty: "" },
  memory: {
    title: "Memory",
    file: "MEMORY.md",
    help: "Facts the bot saved, or that you wrote. Chats read them as notes, not orders. Each saved note says which chat wrote it. Remove anything wrong.",
    empty: "No notes yet. The bot adds facts here as it learns them.",
  },
};

// Earlier versions of the file, newest first. Restoring one loads it into the editor; it is saved, and becomes
// a version itself, only when the owner presses Save.
function History({ botId, kind, styles, onRestore }: { botId: string; kind: FileKind; styles: Styles; onRestore(text: string): void }) {
  const fileHistory = useRpc(fileHistoryRpc);
  const fileVersion = useRpc(fileVersionRpc);
  const history = useQuery({ queryKey: ["bots", "history", botId, kind], queryFn: () => fileHistory({ botId, file: kind }) });
  const restore = useMutation({ mutationFn: (id: string) => fileVersion({ botId, file: kind, id }), onSuccess: ({ text }) => onRestore(text) });
  const [open, setOpen] = useState(false);
  const versions = history.data?.versions ?? [];
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.row}>
        <Button kind="quiet" icon="History" label={open ? "Hide earlier versions" : `Earlier versions${versions.length ? ` (${versions.length})` : ""}`} styles={styles} onPress={() => setOpen(!open)} />
      </View>
      {open ? (
        history.error ? (
          <Text style={styles.danger}>Could not load versions: {errorText(history.error)}</Text>
        ) : versions.length === 0 ? (
          <Text style={styles.muted}>No earlier versions yet. Each save keeps the text it replaces.</Text>
        ) : (
          <View style={styles.list}>
            {versions.map((version) => (
              <View key={version.id} style={[styles.listRow, styles.spread, { flexDirection: "row" }]}>
                <Text style={styles.muted} accessibilityLabel={`Replaced ${new Date(version.savedAt).toLocaleString()}, ${version.chars} characters`}>
                  Replaced {relativeTime(version.savedAt)} · {version.chars.toLocaleString()} chars
                </Text>
                <Button kind="quiet" icon="RotateCcw" label={restore.isPending && restore.variables === version.id ? "Loading…" : "Load"} hint="Puts this version in the editor. Save to keep it." disabled={restore.isPending} styles={styles} onPress={() => restore.mutate(version.id)} />
              </View>
            ))}
          </View>
        )
      ) : null}
      {restore.error ? <Text style={styles.danger}>{errorText(restore.error)}</Text> : null}
    </View>
  );
}

export function FileEditor({ botId, kind, file, styles, note }: { botId: string; kind: FileKind; file: BotFile; styles: Styles; note?: string }) {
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
  const copy = TEXT[kind];

  return (
    <Section title={copy.title} styles={styles} action={<Text style={styles.small}>{copy.file}</Text>}>
      <Text style={styles.muted}>{copy.help}</Text>
      {note ? <Text style={styles.small}>{note}</Text> : null}
      <TextInput accessibilityLabel={copy.title} style={styles.editor} multiline value={text} onChangeText={setText} autoCapitalize="none" autoCorrect={false} placeholder={copy.empty || undefined} />
      <View style={styles.spread}>
        <Text style={over ? styles.danger : styles.small}>
          {text.length.toLocaleString()} / {MAX_FILE_CHARS.toLocaleString()} characters
        </Text>
        <View style={styles.row}>
          {dirty ? <Button kind="quiet" label="Discard" styles={styles} onPress={() => setText(base.text)} /> : null}
          <Button kind="primary" label={save.isPending ? "Saving…" : dirty ? "Save" : "Saved"} disabled={!dirty || over || save.isPending} styles={styles} onPress={() => save.mutate()} />
        </View>
      </View>
      {stale && dirty ? (
        <View style={[styles.row, { justifyContent: "space-between" }]}>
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
      <History botId={botId} kind={kind} styles={styles} onRestore={setText} />
    </Section>
  );
}
