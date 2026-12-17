import { useRpc } from "@getpaseo/plugin/client";
import { SettingsSwitch, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import type { z } from "zod";
import { type Bot, mcpServersRpc } from "../shared/bots";
import { Button, Chip, errorText, Field, type Styles } from "./ui";
import { parseServerDraft, type ServerDraft } from "./tools-settings-model";

type Action = z.input<typeof mcpServersRpc.input>["action"];

// MCP servers this bot's own chats and workers get: added by hand or copied from Claude Code, Claude Desktop or
// Cursor on this computer. Chats from Slack, GitHub or Jira and read-only runs never get them.
export function ToolsSettings({ bot, styles }: { bot: Bot; styles: Styles }) {
  const call = useRpc(mcpServersRpc);
  const queryClient = useQueryClient();
  const key = ["bots", "mcp", bot.id];
  const data = useQuery({ queryKey: key, queryFn: () => call({ botId: bot.id, action: { kind: "list" } }) });
  const act = useMutation({ mutationFn: (action: Action) => call({ botId: bot.id, action }), onSuccess: (result) => queryClient.setQueryData(key, result) });
  const [adding, setAdding] = useState(false);
  const servers = data.data?.servers ?? [];
  const others = data.data?.importable ?? [];
  return (
    <View style={{ gap: 12 }}>
      <Text style={styles.muted}>Extra tools from MCP servers, for {bot.name}'s chats and workers. New and reopened chats pick up changes. Chats from Slack, GitHub or Jira and Look around never get them. Each tool still asks for approval unless the bot's mode allows it.</Text>
      {data.isPending ? <Text style={styles.small}>Loading…</Text> : null}
      {data.error ? <Text accessibilityRole="alert" style={styles.danger}>Could not load tools: {errorText(data.error)}</Text> : null}
      {!data.isPending && !data.error && servers.length === 0 ? <Text style={styles.small}>No servers yet. Add one below, or copy one you already use in another app.</Text> : null}
      {servers.map((server) => (
        <View key={server.name} style={[styles.listRow, { gap: 6 }]}>
          <SettingsSwitch label={server.name} hint={`${server.type === "stdio" ? "Runs" : "Connects to"} ${server.target}${server.secretKeys.length ? ` · with ${server.secretKeys.join(", ")} (hidden)` : ""}`} value={server.enabled} disabled={act.isPending} onValueChange={(enabled) => act.mutate({ kind: "toggle", name: server.name, enabled })} />
          <View style={styles.row}>
            <Button kind="quiet" size="small" label="Remove" tooltip={`${bot.name} loses ${server.name}'s tools in new chats`} disabled={act.isPending} styles={styles} onPress={() => act.mutate({ kind: "remove", name: server.name })} />
          </View>
        </View>
      ))}
      {others.length ? (
        <View style={{ gap: 6 }}>
          <Text style={styles.label}>Already set up in other apps</Text>
          <View style={styles.row}>
            {others.map((other) => (
              <Chip key={`${other.source}:${other.name}`} label={`${other.name} · ${other.source}`} on={false} styles={styles} onPress={() => act.mutate({ kind: "import", source: other.source, name: other.name })} />
            ))}
          </View>
          <Text style={styles.small}>Copying a server copies its settings, including any keys, into this bot's private folder.</Text>
        </View>
      ) : null}
      {adding ? <AddServer styles={styles} busy={act.isPending} onCancel={() => setAdding(false)} onSave={(name, config) => act.mutate({ kind: "save", name, config }, { onSuccess: () => setAdding(false) })} /> : <Button kind="secondary" label="Add a server" icon="Plus" styles={styles} onPress={() => setAdding(true)} />}
      {act.error ? <Text accessibilityRole="alert" style={styles.danger}>{errorText(act.error)}</Text> : null}
    </View>
  );
}

function AddServer({ styles, busy, onSave, onCancel }: { styles: Styles; busy: boolean; onSave(name: string, config: NonNullable<ReturnType<typeof parseServerDraft>["config"]>): void; onCancel(): void }) {
  const [draft, setDraft] = useState<ServerDraft>({ name: "", type: "http", target: "", secrets: "" });
  const parsed = parseServerDraft(draft);
  return (
    <View style={[styles.panel, { gap: 12 }]}>
      <Text style={styles.section}>Add an MCP server</Text>
      <Field label="Name" styles={styles} help="Letters, digits, hyphens and underscores; the bot sees tools as name__tool.">
        <TextInput accessibilityLabel="Server name" style={styles.input} value={draft.name} onChangeText={(name) => setDraft({ ...draft, name })} placeholder="notion" autoCapitalize="none" autoCorrect={false} />
      </Field>
      <View accessibilityRole="radiogroup" style={styles.row}>
        <Chip label="URL (HTTP)" on={draft.type === "http"} styles={styles} onPress={() => setDraft({ ...draft, type: "http" })} />
        <Chip label="URL (SSE)" on={draft.type === "sse"} styles={styles} onPress={() => setDraft({ ...draft, type: "sse" })} />
        <Chip label="Command on this computer" on={draft.type === "stdio"} styles={styles} onPress={() => setDraft({ ...draft, type: "stdio" })} />
      </View>
      <Field label={draft.type === "stdio" ? "Command" : "URL"} styles={styles} help={draft.type === "stdio" ? "The program and its arguments, as you would type them, for example npx -y @modelcontextprotocol/server-filesystem /tmp." : "The server's address, for example https://mcp.notion.com/mcp."}>
        <TextInput accessibilityLabel={draft.type === "stdio" ? "Command" : "URL"} style={styles.input} value={draft.target} onChangeText={(target) => setDraft({ ...draft, target })} autoCapitalize="none" autoCorrect={false} />
      </Field>
      <Field label={draft.type === "stdio" ? "Environment (optional)" : "Headers (optional)"} styles={styles} help="One per line as NAME=value. Values are kept in the bot's private folder and never shown again.">
        <TextInput accessibilityLabel="Secrets" style={[styles.input, { minHeight: 64, textAlignVertical: "top" }]} multiline secureTextEntry={false} value={draft.secrets} onChangeText={(secrets) => setDraft({ ...draft, secrets })} autoCapitalize="none" autoCorrect={false} placeholder={draft.type === "stdio" ? "API_KEY=…" : "Authorization=Bearer …"} />
      </Field>
      {parsed.error && (draft.name || draft.target) ? <Text style={styles.warning}>{parsed.error}</Text> : null}
      <View style={styles.row}>
        <Button kind="primary" label={busy ? "Adding…" : "Add server"} disabled={busy || !parsed.config} hint={parsed.error ?? undefined} styles={styles} onPress={() => parsed.config && onSave(draft.name.trim(), parsed.config)} />
        <Button kind="quiet" label="Cancel" styles={styles} onPress={onCancel} />
      </View>
    </View>
  );
}
