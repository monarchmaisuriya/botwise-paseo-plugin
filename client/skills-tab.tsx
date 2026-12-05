import { useRpc } from "@getpaseo/plugin/client";
import { SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useRef } from "react";
import { Text, TextInput, View } from "react-native";
import { type BotSkill, skillsRpc, skillChangeRpc, skillPreviewRpc, type SkillChange } from "../shared/workflows";
import { Button, errorText, Field, type Styles } from "./ui";
import { skillDescription } from "../shared/skill-catalog";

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
  const [editing, setEditing] = useState(false);
  const [importing, setImporting] = useState(false);
  const importGeneration = useRef(0);
  const save = useMutation({ mutationFn: (input: SkillChange) => change({ botId, change: input }), onSuccess: async (_data, input) => { if (["save", "restore", "delete"].includes(input.action)) { setSelected(null); setId(""); setText(""); setEditing(false); } setConfirmDelete(null); await cache.invalidateQueries({ queryKey: ["bots"] }); } });
  const load = useMutation({ mutationFn: async () => { const generation = importGeneration.current; return { value: await preview({ source }), generation }; }, onSuccess: ({ value, generation }) => { if (generation !== importGeneration.current) return; setSelected(null); setId(""); setText(value.text); setImported(value.source); setEditing(true); setImporting(false); } });
  const edit = (skill: BotSkill) => { importGeneration.current++; setImporting(false); setSelected(skill); setId(skill.id); setText(skill.text); setImported(""); setEditing(true); };
  return <View style={{ gap: 20 }}>
    <View style={styles.spread}><View style={{ flex: 1, gap: 4 }}><Text style={styles.section}>Private Skills</Text><Text style={styles.muted}>Reusable workflows, available only to this bot.</Text></View><View style={styles.row}><Button label="Import" kind="quiet" styles={styles} disabled={editing || save.isPending || load.isPending} onPress={() => setImporting(!importing)} /><Button label="New Skill" icon="Plus" styles={styles} disabled={editing || save.isPending || load.isPending} onPress={() => { importGeneration.current++; setSelected(null); setId(""); setText(""); setImported(""); setEditing(true); setImporting(false); }} /></View></View>
    {query.isPending ? <Text style={styles.muted}>Loading Skills…</Text> : query.error ? <Text style={styles.danger}>{errorText(query.error)}</Text> : query.data.skills.length === 0 ? <Text style={styles.muted}>No Skills yet. Add a workflow to reuse it across this bot's chats.</Text> : query.data.skills.map((skill) => <View key={skill.id} style={styles.listRow}>
      <SettingsSwitch label={skill.id} value={skill.enabled} disabled={save.isPending || selected?.id === skill.id} onValueChange={(enabled) => save.mutate({ action: "toggle", id: skill.id, enabled, revision: skill.revision })} />
      <Text style={styles.muted}>{skillDescription(skill.text)}</Text>
      <View style={styles.row}>
        <Button label="Edit" kind="quiet" styles={styles} disabled={editing || save.isPending || load.isPending} onPress={() => edit(skill)} />
        {skill.canRestore ? <Button label="Restore previous" kind="quiet" styles={styles} disabled={save.isPending || editing} hint={editing ? "Save or cancel your current draft first" : undefined} onPress={() => save.mutate({ action: "restore", id: skill.id, revision: skill.revision })} /> : null}
        <Button label={confirmDelete === skill.id ? "Confirm move to trash" : "Move to trash"} kind="quiet" styles={styles} disabled={save.isPending || editing} hint={editing ? "Save or cancel your current draft first" : undefined} onPress={() => confirmDelete === skill.id ? save.mutate({ action: "delete", id: skill.id, revision: skill.revision }) : setConfirmDelete(skill.id)} />
      </View>
    </View>)}
    {importing ? <Field label="Import source" styles={styles} help="Copies SKILL.md text only, never scripts or assets. Use a host folder or GitHub source; for skills.sh, open its GitHub link first.">
      <TextInput accessibilityLabel="Skill import source" style={styles.input} value={source} onChangeText={setSource} autoCapitalize="none" placeholder="https://github.com/owner/repo/blob/commit/skill/SKILL.md" />
      <Button label={load.isPending ? "Loading preview…" : "Preview import"} styles={styles} disabled={!source.trim() || load.isPending || editing || save.isPending} onPress={() => load.mutate()} />
      {load.error ? <Text style={styles.danger}>{errorText(load.error)}</Text> : null}
      <Button label="Cancel import" kind="quiet" styles={styles} onPress={() => { importGeneration.current++; setImporting(false); }} />
    </Field> : null}
    {editing ? <Field label={selected ? `Edit ${selected.id}` : "New Skill"} styles={styles} help="Review the workflow before saving. Saving does not run it.">
      <TextInput accessibilityLabel="Skill identifier" style={styles.input} value={id} onChangeText={setId} editable={!selected} autoCapitalize="none" placeholder="release-review" />
      {imported ? <Text style={styles.small}>{imported}</Text> : null}
      <TextInput accessibilityLabel="Skill text" style={[styles.editor, { minHeight: 180 }]} value={text} onChangeText={setText} multiline maxLength={32_000} placeholder="# Release review" />
      <View style={styles.row}>
        <Button label={save.isPending ? "Saving…" : "Save Skill"} styles={styles} disabled={!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || !text.trim() || save.isPending} onPress={() => save.mutate({ action: "save", id, text, revision: selected?.revision ?? "" })} />
        <Button label="Cancel edit" kind="quiet" styles={styles} onPress={() => { setSelected(null); setId(""); setText(""); setEditing(false); }} />
      </View>
    </Field> : null}
    {save.error ? <Text style={styles.danger}>{errorText(save.error)}</Text> : null}
  </View>;
}
