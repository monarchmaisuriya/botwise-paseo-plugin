import { useRpc } from "@getpaseo/plugin/client";
import { SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { type BotSkill, skillsRpc, skillChangeRpc, skillPreviewRpc, type SkillChange } from "../shared/workflows";
import { Button, errorText, Field, type Styles } from "./ui";

export function SkillsTab({ botId, styles }: { botId: string; styles: Styles }) {
  const list = useRpc(skillsRpc);
  const change = useRpc(skillChangeRpc);
  const preview = useRpc(skillPreviewRpc);
  const cache = useQueryClient();
  const query = useQuery({ queryKey: ["bots", "skills", botId], queryFn: () => list({ botId }) });
  const [selected, setSelected] = useState<BotSkill | null>(null);
  const [id, setId] = useState("");
  const [text, setText] = useState("");
  const [source, setSource] = useState("");
  const [imported, setImported] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const save = useMutation({ mutationFn: (input: SkillChange) => change({ botId, change: input }), onSuccess: async () => { setSelected(null); setId(""); setText(""); setConfirmDelete(null); await cache.invalidateQueries({ queryKey: ["bots"] }); } });
  const load = useMutation({ mutationFn: () => preview({ source }), onSuccess: (value) => { setSelected(null); setId(""); setText(value.text); setImported(value.source); } });
  const edit = (skill: BotSkill) => { setSelected(skill); setId(skill.id); setText(skill.text); setImported(""); };
  return <View style={{ gap: 20 }}>
    <Text style={styles.section}>Private Skills</Text>
    <Text style={styles.muted}>Reusable workflows for this bot. Enabled Skills are discovered through its tools, regardless of the working folder. Imports copy only SKILL.md text, not scripts or assets.</Text>
    {query.isPending ? <Text style={styles.muted}>Loading Skills…</Text> : query.error ? <Text style={styles.danger}>{errorText(query.error)}</Text> : query.data.skills.length === 0 ? <Text style={styles.muted}>No Skills yet. Write one below or preview an import.</Text> : query.data.skills.map((skill) => <View key={skill.id} style={styles.panel}>
      <SettingsSwitch label={skill.id} value={skill.enabled} disabled={save.isPending} onValueChange={(enabled) => save.mutate({ action: "toggle", id: skill.id, enabled, revision: skill.revision })} />
      <View style={styles.row}>
        <Button label="Edit" styles={styles} onPress={() => edit(skill)} />
        {skill.canRestore ? <Button label="Restore previous" kind="quiet" styles={styles} disabled={save.isPending} onPress={() => save.mutate({ action: "restore", id: skill.id, revision: skill.revision })} /> : null}
        <Button label={confirmDelete === skill.id ? "Confirm move to trash" : "Move to trash"} kind="quiet" styles={styles} disabled={save.isPending} onPress={() => confirmDelete === skill.id ? save.mutate({ action: "delete", id: skill.id, revision: skill.revision }) : setConfirmDelete(skill.id)} />
      </View>
    </View>)}
    <Field label="Import source" styles={styles} help="Absolute host folder or GitHub blob/raw URL ending in SKILL.md. For skills.sh, use its GitHub source link.">
      <TextInput accessibilityLabel="Skill import source" style={styles.input} value={source} onChangeText={setSource} autoCapitalize="none" placeholder="https://github.com/owner/repo/blob/commit/skill/SKILL.md" />
      <Button label={load.isPending ? "Loading preview…" : "Preview import"} styles={styles} disabled={!source.trim() || load.isPending} onPress={() => load.mutate()} />
      {load.error ? <Text style={styles.danger}>{errorText(load.error)}</Text> : null}
    </Field>
    <Field label={selected ? `Edit ${selected.id}` : "New Skill"} styles={styles} help="Review imported text before saving. Saving does not run it.">
      <TextInput accessibilityLabel="Skill identifier" style={styles.input} value={id} onChangeText={setId} editable={!selected} autoCapitalize="none" placeholder="release-review" />
      {imported ? <Text style={styles.small}>{imported}</Text> : null}
      <TextInput accessibilityLabel="Skill text" style={[styles.editor, { minHeight: 180 }]} value={text} onChangeText={setText} multiline maxLength={32_000} placeholder="# Release review" />
      <View style={styles.row}>
        <Button label={save.isPending ? "Saving…" : "Save Skill"} styles={styles} disabled={!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || !text.trim() || save.isPending} onPress={() => save.mutate({ action: "save", id, text, revision: selected?.revision ?? "" })} />
        {selected ? <Button label="Cancel edit" kind="quiet" styles={styles} onPress={() => { setSelected(null); setId(""); setText(""); }} /> : null}
      </View>
    </Field>
    {save.error ? <Text style={styles.danger}>{errorText(save.error)}</Text> : null}
  </View>;
}
