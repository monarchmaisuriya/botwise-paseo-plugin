import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { approvalRulesRpc, type Bot, type BotPatch, type Conversation, type FollowUp, getBotRpc, homeRpc, patchBotRpc, LOOK_AROUND_LABELS, type LookAround, memoryEditRpc, memoryHistoryRpc, removeBotRpc, STALE_CHOICES, TIDY_UP_LABELS, type TidyUp } from "../shared/bots";
import { BotForm } from "./bot-form";
import { FileEditor } from "./file-editor";
import { memoryContextRpc } from "../shared/bots";
import { deleteBotAndReturnHome } from "./delete-bot-flow";
import { Button, Chip, errorText, FixedIcon, hovered, relativeTime, SectionHeader, type Styles, Tip } from "./ui";
import { followUpLine, workerModeChoices, workerModeHint, workerModeSummary } from "./autonomy-settings-model";
import { filterSettings, groupsFor, type SettingsPage, type SettingsSectionId } from "./settings-groups";
import { SkillsTab } from "./skills-tab";
import { ConnectorsTab } from "./connectors-tab";
import { ToolsSettings } from "./tools-settings";

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;

// Saves one setting: the server applies only the fields named, on top of the bot as it is now, so a save from a
// screen that has not refreshed yet never puts back older values.
// A failed save also shows a toast, because the error line can be far from the switch that was changed.
function useSave(bot: Bot) {
  const patchBot = useRpc(patchBotRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({ mutationFn: (patch: BotPatch) => patchBot({ botId: bot.id, patch }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["bots"] }), onError: (error) => toast.show(`Couldn't save: ${errorText(error)}`, { variant: "error" }) });
}

function MemoryHistory({ bot, styles }: { bot: Bot; styles: Styles }) {
  const history = useRpc(memoryHistoryRpc);
  const edit = useRpc(memoryEditRpc);
  const queryClient = useQueryClient();
  const rows = useQuery({ queryKey: ["bots", "memory-history", bot.id], queryFn: () => history({ botId: bot.id }) });
  const undo = useMutation({ mutationFn: (rowId: string) => edit({ botId: bot.id, action: "undo", rowId }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["bots"] }) });
  const who: Record<string, string> = { chat: "A chat", owner: "You", "tidy-up": "Tidy memory", undo: "Undo" };
  if (rows.isPending) return <Text style={styles.muted}>Loading history…</Text>;
  if (rows.error) return <Text style={styles.danger}>Couldn't load history: {errorText(rows.error)}</Text>;
  if (rows.data.rows.length === 0) return <Text style={styles.muted}>No changes yet.</Text>;
  return (
    <View style={{ gap: 0 }}>
      {rows.data.rows.slice(0, 30).map((row) => (
        <View key={row.id} style={[styles.listRow, { flexDirection: "row", gap: 12, alignItems: "flex-start" }]}>
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={styles.small}>
              {row.by === "chat" && row.source ? `From ${row.source}` : who[row.by]} · {relativeTime(row.at)}
            </Text>
            {row.added.map((line) => (
              <Text key={`+${line}`} style={[styles.body, { color: styles.colors.statusSuccess }]} numberOfLines={3}>
                + {line.replace(/^- /, "")}
              </Text>
            ))}
            {row.removed.map((line) => (
              <Text key={`-${line}`} style={[styles.muted, { textDecorationLine: "line-through" }]} numberOfLines={3}>
                − {line.replace(/^- /, "")}
              </Text>
            ))}
          </View>
          <Button kind="quiet" size="small" icon="Undo2" label="Undo" disabled={undo.isPending} hint="Puts MEMORY.md back to how it was before this change" styles={styles} onPress={() => undo.mutate(row.id)} />
        </View>
      ))}
      {undo.error ? <Text style={styles.danger}>{errorText(undo.error)}</Text> : null}
    </View>
  );
}

function SoulAndMemory({ bot, styles }: { bot: Bot; styles: Styles }) {
  const save = useSave(bot);
  const context = useRpc(memoryContextRpc);
  const availability = useQuery({ queryKey: ["bots", "memory-context"], queryFn: () => context({}), refetchInterval: 60_000 });
  const getBot = useRpc(getBotRpc);
  const edit = useRpc(memoryEditRpc);
  const queryClient = useQueryClient();
  const files = useQuery({ queryKey: ["bots", "bot", bot.id], queryFn: () => getBot({ botId: bot.id }) });
  const [view, setView] = useState<"facts" | "history" | "file">("facts");
  const [fact, setFact] = useState("");
  const add = useMutation({
    mutationFn: () => edit({ botId: bot.id, action: "add", fact }),
    onSuccess: async () => {
      setFact("");
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
    },
  });
  const forget = useMutation({ mutationFn: (line: string) => edit({ botId: bot.id, action: "forget", fact: line }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["bots"] }) });
  if (files.isPending) return <Text style={styles.muted}>Loading…</Text>;
  if (files.error) return <Text style={styles.danger}>{errorText(files.error)}</Text>;
  const facts = files.data.memory.text.split("\n").filter((line) => line.trim());
  return (
    <View style={{ gap: 24 }}>
      <FileEditor botId={bot.id} kind="soul" file={files.data.soul} styles={styles} />
      <View style={{ gap: 10 }}>
        <SettingsSwitch label="Bot-specific memory" hint="Let this bot use and update saved notes. Off keeps notes and history; it does not disable Memorise or erase existing chats. New prompt settings apply when a session reopens." value={bot.memoryEnabled} disabled={save.isPending} onValueChange={(memoryEnabled) => save.mutate({ memoryEnabled })} />
        <Text style={styles.muted}>{availability.data?.reason ?? (availability.error ? "Could not check Memorise. Your setting has not changed." : "Checking shared-memory availability…")}</Text>
        <Text style={styles.muted}>Keep the bot's role in Instructions, work in items, and shared project knowledge in Memorise when available. These notes belong to {bot.name}. You can edit them while bot memory is off.</Text>
        <View style={[styles.row, { gap: 6 }]} accessibilityRole="tablist" accessibilityLabel="Memory view">
          {(["facts", "history", "file"] as const).map((id) => (
            <Chip key={id} role="tab" on={view === id} label={id === "facts" ? "What it knows" : id === "history" ? "History" : "Edit file"} tooltip={id === "facts" ? "The facts it keeps, one per line" : id === "history" ? "Every change to memory, with Undo" : "Edit MEMORY.md directly"} styles={styles} onPress={() => setView(id)} />
          ))}
        </View>
        {view === "facts" ? (
          <View style={{ gap: 0 }}>
            {facts.length === 0 ? <Text style={styles.muted}>No facts saved yet.</Text> : null}
            {facts.map((line) => (
              <View key={line} style={[styles.listRow, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
                <Text style={[styles.body, { flex: 1 }]}>{line.replace(/^- /, "")}</Text>
                <Button kind="quiet" size="small" label="Forget" disabled={forget.isPending} styles={styles} onPress={() => forget.mutate(line)} />
              </View>
            ))}
            <View style={[styles.row, { marginTop: 10 }]}>
              <TextInput accessibilityLabel="Add memory" style={[styles.input, { flex: 1, minWidth: 220 }]} value={fact} onChangeText={setFact} placeholder="Remember something new…" onSubmitEditing={() => fact.trim() && add.mutate()} />
              <Button kind="secondary" label={add.isPending ? "Adding…" : "Add memory"} disabled={!fact.trim() || add.isPending} styles={styles} onPress={() => add.mutate()} />
            </View>
            {add.error ? <Text style={styles.danger}>{errorText(add.error)}</Text> : null}
            {forget.error ? <Text style={styles.danger}>{errorText(forget.error)}</Text> : null}
          </View>
        ) : null}
        {view === "history" ? <MemoryHistory bot={bot} styles={styles} /> : null}
        {view === "file" ? <FileEditor botId={bot.id} kind="memory" file={files.data.memory} styles={styles} /> : null}
      </View>
    </View>
  );
}

function WhoCanAsk({ bot, styles }: { bot: Bot; styles: Styles }) {
  const save = useSave(bot);
  const [handle, setHandle] = useState("");
  const list = bot.whoCanAsk;
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.muted}>By default, only you can ask {bot.name}. People you add here may ask from Slack, GitHub or Jira. Write each with its service in front: slack:U0123ABCD (member ID), github:octocat (login) or jira: followed by the account ID. Their requests run on your access, on this computer, so add only people you'd trust at your keyboard.</Text>
      <View style={[styles.listRow, { flexDirection: "row", justifyContent: "space-between" }]}>
        <Text style={styles.body}>You</Text>
        <Text style={styles.small}>Owner</Text>
      </View>
      {list.map((person) => (
        <View key={person} style={[styles.listRow, { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }]}>
          <Text style={[styles.body, { flex: 1, minWidth: 0 }]} numberOfLines={1}>
            {person}
          </Text>
          <Button kind="quiet" size="small" label="Remove" tooltip={`Stop ${person} from asking ${bot.name}`} disabled={save.isPending} styles={styles} onPress={() => save.mutate({ whoCanAsk: list.filter((other) => other !== person) })} />
        </View>
      ))}
      <View style={styles.row}>
        <TextInput accessibilityLabel="Person to add" style={[styles.input, { flex: 1, minWidth: 220 }]} value={handle} onChangeText={setHandle} placeholder="slack:U0123ABCD, github:login or jira:account-id" autoCapitalize="none" autoCorrect={false} />
        <Button
          kind="secondary"
          label={save.isPending ? "Adding…" : "Add"}
          hint={!handle.trim() ? "Type a person first, such as slack:U0123ABCD" : list.includes(handle.trim()) ? "Already in the list" : `Let ${handle.trim()} ask ${bot.name}`}
          disabled={save.isPending || !handle.trim() || list.includes(handle.trim())}
          styles={styles}
          onPress={() => save.mutate({ whoCanAsk: [...list, handle.trim()] }, { onSuccess: () => setHandle("") })}
        />
      </View>
      {list.length ? <Button kind="quiet" size="small" label="Keep only me" tooltip="Remove everyone else" disabled={save.isPending} styles={styles} onPress={() => save.mutate({ whoCanAsk: [] })} /> : null}
      {save.error ? <Text style={styles.danger}>{errorText(save.error)}</Text> : null}
    </View>
  );
}

// Commands the owner chose Always allow for. Each runs again without asking only as exactly this text in exactly
// this folder; removing one makes the bot ask again.
function RememberedCommands({ bot, styles }: { bot: Bot; styles: Styles }) {
  const read = useRpc(approvalRulesRpc);
  const queryClient = useQueryClient();
  const rules = useQuery({ queryKey: ["bots", "approvals", bot.id], queryFn: () => read({ botId: bot.id }) });
  const remove = useMutation({ mutationFn: (id: string) => read({ botId: bot.id, remove: id }), onSuccess: (data) => queryClient.setQueryData(["bots", "approvals", bot.id], data) });
  const rows = rules.data?.rules ?? [];
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.muted}>Commands you chose Always allow for in Needs you. {bot.name} runs each again without asking, but only exactly this command in exactly this folder. Chats from Slack, GitHub or Jira never use them.</Text>
      {rules.isPending ? <Text style={styles.small}>Loading…</Text> : null}
      {rules.error ? <Text accessibilityRole="alert" style={styles.danger}>Could not load remembered commands: {errorText(rules.error)}</Text> : null}
      {!rules.isPending && !rules.error && rows.length === 0 ? <Text style={styles.small}>None yet. Choose Always allow on a command in Needs you to add one.</Text> : null}
      {rows.map((rule) => (
        <View key={rule.id} style={[styles.listRow, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text selectable style={styles.code} numberOfLines={2}>{rule.command}</Text>
            <Text style={styles.small} numberOfLines={1}>in {rule.cwd} · {rule.uses ? `used ${rule.uses} ${rule.uses === 1 ? "time" : "times"}, last ${relativeTime(rule.lastUsedAt!)}` : "not used yet"}</Text>
          </View>
          <Button kind="quiet" size="small" label="Remove" tooltip={`${bot.name} asks again before running this`} disabled={remove.isPending} styles={styles} onPress={() => remove.mutate(rule.id)} />
        </View>
      ))}
      {remove.error ? <Text style={styles.danger}>{errorText(remove.error)}</Text> : null}
    </View>
  );
}

function LookFor({ value, disabled, styles, onSave }: { value: string; disabled: boolean; styles: Styles; onSave(text: string): void }) {
  const [text, setText] = useState(value);
  return (
    <View style={{ gap: 6, marginTop: 10 }}>
      <Text style={styles.label}>Look for</Text>
      <View style={styles.row}>
        <TextInput accessibilityLabel="Look for" editable={!disabled} style={[styles.input, { flex: 1, minWidth: 220 }]} value={text} onChangeText={setText} placeholder="Anything waiting on you" maxLength={500} />
        <Button kind="secondary" label={text === value ? "Saved" : "Save"} disabled={disabled || text === value} styles={styles} onPress={() => onSave(text.trim())} />
      </View>
    </View>
  );
}

// Workers and follow-up: how far a bot carries its work without the owner nudging it.
function WorkersAndFollowUp({ bot, styles, save }: { bot: Bot; styles: Styles; save: ReturnType<typeof useSave> }) {
  const readHome = useRpc(homeRpc);
  const home = useQuery({ queryKey: ["bots", "home", bot.id, "follow-ups"], queryFn: () => readHome({ botId: bot.id }) });
  const follow = (patch: Partial<FollowUp>) => save.mutate({ followUp: { ...bot.followUp, ...patch } });
  const rows = home.data?.followUps ?? [];
  return (
    <>
      <SettingsCard>
        <SettingsSelect label="Worker mode" value={bot.workerMode.kind} options={workerModeChoices(bot.provider)} onValueChange={(kind) => save.mutate({ workerMode: { kind: kind as "fast" | "chat" } })} />
        <Text style={styles.small}>{workerModeHint(bot)}</Text>
        <SettingsSwitch label="Tell the bot when a worker ends" hint="Posts the outcome and branch to Home Chat, naming the item, so the bot can pick the work up." value={bot.wakeOnEvents} onValueChange={(wakeOnEvents) => save.mutate({ wakeOnEvents })} />
      </SettingsCard>
      <SettingsCard>
        <SettingsSwitch label="Follow up on open items" hint="Sends Waiting, Planned and stale items to Home Chat so the bot checks them. After 3 follow-ups with no progress an item moves to Needs you. Skipped while Home Chat waits on your approval. Uses your agent plan." value={bot.followUp.on} onValueChange={(on) => follow({ on })} />
        <SettingsSelect label="How often" disabled={!bot.followUp.on} value={bot.followUp.every} options={(Object.keys(LOOK_AROUND_LABELS) as Array<keyof typeof LOOK_AROUND_LABELS>).map((value) => ({ value, label: LOOK_AROUND_LABELS[value] }))} onValueChange={(every) => follow({ every: every as FollowUp["every"] })} />
        <SettingsSwitch label="Weekdays only" disabled={!bot.followUp.on} value={bot.followUp.weekdaysOnly} onValueChange={(weekdaysOnly) => follow({ weekdaysOnly })} />
      </SettingsCard>
      {home.error ? <Text accessibilityRole="alert" style={styles.danger}>Could not load recent follow-ups: {errorText(home.error)}</Text> : null}
      {rows.length ? (
        <View style={{ gap: 4 }}>
          <Text style={styles.section}>Recent follow-ups</Text>
          {rows.map((row) => <Text key={row.at} style={styles.small}>{relativeTime(row.at)} · {followUpLine(row)}</Text>)}
        </View>
      ) : bot.followUp.on && !home.isPending ? <Text style={styles.small}>No follow-up has run yet.</Text> : null}
    </>
  );
}

// One page of a bot's configuration. Wide screens show a section list beside the chosen section; compact screens a
// searchable list of sections that open in place. Both layouts share one tree and every section stays mounted, so
// moving around or resizing the window never drops a draft.
export function SettingsTab({ bot, styles, openScreen, page = "settings", conversations = [], navigation, initialSection = null }: { bot: Bot; styles: Styles; openScreen: OpenScreen; page?: SettingsPage; conversations?: Conversation[]; navigation?: PluginScreenProps["navigation"]; initialSection?: SettingsSectionId | null }) {
  const save = useSave(bot);
  const removeBot = useRpc(removeBotRpc);
  const toast = useToast();
  const queryClient = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<SettingsSectionId | null>(initialSection);
  const [opened, setOpened] = useState<ReadonlySet<SettingsSectionId>>(() => new Set(initialSection ? [initialSection] : []));
  // A link that names a section selects and opens it, also when this page is already showing.
  useEffect(() => {
    if (!initialSection) return;
    setSelected(initialSection);
    setOpened((now) => new Set([...now, initialSection]));
  }, [initialSection]);
  const remove = useMutation({
    mutationFn: () => deleteBotAndReturnHome({
      remove: async () => {
        const { trashedTo, archived, warning } = await removeBot({ botId: bot.id });
        toast.show(`${bot.name} deleted. ${archived} chats archived. Its folder was moved to ${trashedTo}${warning ? ` ${warning}` : ""}`, { variant: warning ? "warning" : "success" });
      },
      openHome: () => openScreen({ screenId: "bots" }),
      refresh: () => queryClient.invalidateQueries({ queryKey: ["bots"] }),
    }),
  });
  const look = (patch: Partial<LookAround>) => save.mutate({ lookAround: { ...bot.lookAround, ...patch } });
  const tidy = (patch: Partial<TidyUp>) => save.mutate({ tidyUp: { ...bot.tidyUp, ...patch } });
  const background = bot.provider.startsWith("claude");

  const sections: Record<SettingsSectionId, { title: string; summary: string; body: ReactNode }> = {
    skills: { title: "Skills", summary: "Reusable workflows the bot reads when they fit", body: <SkillsTab botId={bot.id} styles={styles} /> },
    connectors: { title: "Connectors", summary: "Reach this bot from Slack, GitHub or Jira", body: <ConnectorsTab bot={bot} conversations={conversations} styles={styles} navigation={navigation} active={styles.compact ? opened.has("connectors") : selected === "connectors"} /> },
    notifications: { title: "Notifications", summary: "Approvals, completed work and failures", body: (
      <SettingsCard>
        <SettingsSwitch label="Needs you" hint="An item needs your decision, or a background chat waits for approval." value={bot.notifications.needsPermission} onValueChange={(value) => save.mutate({ notifications: { ...bot.notifications, needsPermission: value } })} />
        <SettingsSwitch label="Task complete" hint="An item is done." value={bot.notifications.taskComplete} onValueChange={(value) => save.mutate({ notifications: { ...bot.notifications, taskComplete: value } })} />
        <SettingsSwitch label="Couldn't finish" hint="An automation run or a chat fails." value={bot.notifications.couldNotFinish} onValueChange={(value) => save.mutate({ notifications: { ...bot.notifications, couldNotFinish: value } })} />
      </SettingsCard>
    ) },
    instructions: { title: "Instructions & memory", summary: `Role instructions · bot memory ${bot.memoryEnabled ? "on" : "off"}`, body: <SoulAndMemory bot={bot} styles={styles} /> },
    "skills-tools": { title: "Tools", summary: "MCP servers for this bot's chats and workers", body: <ToolsSettings bot={bot} styles={styles} /> },
    tidy: { title: "Tidy memory", summary: !bot.memoryEnabled ? "Paused · bot memory is off" : bot.tidyUp.on ? TIDY_UP_LABELS[bot.tidyUp.every] : "Off", body: (
      <SettingsCard>
        <SettingsSwitch label="Tidy memory" hint={!bot.memoryEnabled ? "Paused while bot-specific memory is off. Your cleanup preference is kept." : "Removes only exact duplicate fact lines overnight. Distinct notes stay unchanged. No model call; each change has Undo."} disabled={!bot.memoryEnabled} value={bot.tidyUp.on} onValueChange={(on) => tidy({ on })} />
        <SettingsSelect label="When" disabled={!bot.tidyUp.on || !bot.memoryEnabled} value={bot.tidyUp.every} options={(Object.keys(TIDY_UP_LABELS) as Array<keyof typeof TIDY_UP_LABELS>).map((value) => ({ value, label: TIDY_UP_LABELS[value] }))} onValueChange={(every) => tidy({ every })} />
      </SettingsCard>
    ) },
    workers: { title: "Workers & follow-up", summary: workerModeSummary(bot), body: <WorkersAndFollowUp bot={bot} styles={styles} save={save} /> },
    look: { title: "Look around", summary: bot.lookAround.on ? LOOK_AROUND_LABELS[bot.lookAround.every] : "Off · suggest next steps without changing files", body: (
      <>
        <SettingsCard>
          <SettingsSwitch label="Look around" hint={background ? "A few times a day it reads what's waiting for you and lists next steps under Suggestions. Read-only: anything that would write, run or send is refused. Uses your agent plan." : "Needs Claude Code."} disabled={!background} value={bot.lookAround.on} onValueChange={(on) => look({ on })} />
          <SettingsSelect label="How often" disabled={!bot.lookAround.on} value={bot.lookAround.every} options={(Object.keys(LOOK_AROUND_LABELS) as Array<keyof typeof LOOK_AROUND_LABELS>).map((value) => ({ value, label: LOOK_AROUND_LABELS[value] }))} onValueChange={(every) => look({ every })} />
          <SettingsSwitch label="Weekdays only" disabled={!bot.lookAround.on} value={bot.lookAround.weekdaysOnly} onValueChange={(weekdaysOnly) => look({ weekdaysOnly })} />
        </SettingsCard>
        <LookFor value={bot.lookAround.focus} disabled={!bot.lookAround.on} styles={styles} onSave={(focus) => look({ focus })} />
      </>
    ) },
    items: { title: "Items", summary: bot.itemsStaleDays === null ? "No stale-item reminders" : `Flag quiet work after ${bot.itemsStaleDays} days`, body: (
      <SettingsCard>
        <SettingsSelect label="Mark items stale after" value={bot.itemsStaleDays === null ? "never" : String(bot.itemsStaleDays)} options={[...STALE_CHOICES.map((days) => ({ value: String(days), label: `${days} days` })), { value: "never", label: "Never" }]} onValueChange={(value) => save.mutate({ itemsStaleDays: value === "never" ? null : Number(value) })} />
      </SettingsCard>
    ) },
    remembered: { title: "Remembered commands", summary: "Commands this bot may run again without asking", body: <RememberedCommands bot={bot} styles={styles} /> },
    who: { title: "Who can ask", summary: bot.whoCanAsk.length ? `You and ${bot.whoCanAsk.length} approved ${bot.whoCanAsk.length === 1 ? "person" : "people"}` : "Only you · Slack, GitHub and Jira access", body: <WhoCanAsk bot={bot} styles={styles} /> },
    pause: { title: bot.enabled ? "Pause" : "Paused", summary: bot.enabled ? "Stop new chats, automations and background runs" : "Nothing runs until you resume", body: (
      <View style={{ gap: 8 }}>
        <Text style={styles.muted}>{bot.enabled ? "Pausing stops new chats, automations, look around and memory upkeep. Chats already open keep working." : "Nothing runs for you until you turn it back on."}</Text>
        <View style={styles.row}>
          <Button kind={bot.enabled ? "secondary" : "primary"} label={save.isPending ? "Saving…" : bot.enabled ? "Pause bot" : "Resume bot"} disabled={save.isPending} styles={styles} onPress={() => save.mutate({ enabled: !bot.enabled })} />
        </View>
      </View>
    ) },
    delete: { title: "Delete bot", summary: "Move saved files to trash and archive its chats", body: (
      <View style={{ gap: 8 }}>
        <Text style={styles.muted}>Moves {bot.name}'s folder (instructions, memory, items, automations) to Botwise's trash folder and archives its chats, interrupting any running work. Bot-only plain-folder workspaces are archived too. Shared workspaces, workspaces with terminals, and git checkouts or worktrees stay open. Chat history is kept.</Text>
        <View style={styles.row}>
          {confirmDelete ? (
            <>
              <Button kind="danger" label={remove.isPending ? "Deleting…" : `Delete ${bot.name}`} disabled={remove.isPending} styles={styles} onPress={() => remove.mutate()} />
              <Button kind="quiet" label="Keep it" styles={styles} onPress={() => setConfirmDelete(false)} />
            </>
          ) : (
            <Button kind="danger" label="Delete bot…" styles={styles} onPress={() => setConfirmDelete(true)} />
          )}
        </View>
        {remove.error ? <Text style={styles.danger}>{errorText(remove.error)}</Text> : null}
      </View>
    ) },
  };
  const titles = Object.fromEntries(Object.entries(sections).map(([id, section]) => [id, `${section.title} ${section.summary}`])) as Record<SettingsSectionId, string>;
  const groups = filterSettings(query, titles, page);
  const all = groupsFor(page);
  const matching = new Set(groups.flatMap((group) => group.sections.map((section) => section.id)));
  const wide = !styles.compact;
  // On wide screens one section shows at a time: the one chosen, else the first that matches the search.
  const current = selected && matching.has(selected) ? selected : groups[0]?.sections[0]?.id ?? null;
  const c = styles.colors;

  const search = <TextInput accessibilityLabel={`Search ${page}`} style={styles.input} value={query} onChangeText={setQuery} placeholder={page === "knowledge" ? "Search knowledge" : "Search settings"} autoCapitalize="none" autoCorrect={false} />;
  const noMatch = groups.length === 0 ? <Text style={styles.muted}>Nothing matches "{query.trim()}". Try words like {page === "knowledge" ? "memory, skills or tools" : "workers, approvals or slack"}.</Text> : null;
  const single = query.trim().length > 0 && matching.size === 1;
  const toggle = (id: SettingsSectionId) => setOpened((now) => { const next = new Set(now); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return (
    <View style={{ gap: 24 }}>
      {page === "settings" ? (
        <View style={[styles.card, { gap: 12 }]}>
          <SectionHeader title="Profile" icon="IdCard" styles={styles} />
          <BotForm key={bot.id} bot={bot} styles={styles} onSaved={() => undefined} />
        </View>
      ) : null}

      <View style={{ flexDirection: wide ? "row" : "column", gap: wide ? 24 : 16, alignItems: wide ? "flex-start" : "stretch" }}>
        <View style={wide ? { width: 220, gap: 12 } : { gap: 16 }}>
          {search}
          {wide ? groups.map((group) => (
            <View key={group.title} style={{ gap: 2 }}>
              <Text style={[styles.label, { paddingHorizontal: 8, paddingBottom: 2 }]} accessibilityRole="header">{group.title}</Text>
              <View accessibilityRole="tablist" style={{ gap: 2 }}>
                {group.sections.map((entry) => {
                  const on = entry.id === current;
                  return (
                    <Tip key={entry.id} styles={styles} tooltip={sections[entry.id].summary} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={sections[entry.id].title} onPress={() => setSelected(entry.id)} style={(state) => [{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 36, paddingHorizontal: 8, borderRadius: 8 }, on ? { backgroundColor: c.surface2 } : hovered(state) ? styles.hover : null]}>
                      <FixedIcon name={entry.icon} size={15} color={on ? c.foreground : c.foregroundMuted} />
                      <Text style={on ? styles.tabTextOn : styles.tabText} numberOfLines={1}>{sections[entry.id].title}</Text>
                    </Tip>
                  );
                })}
              </View>
            </View>
          )) : null}
        </View>
        <View style={wide ? { flex: 1, minWidth: 0 } : { gap: 16 }}>
          {noMatch}
          {all.map((group) => (
            <View key={group.title} style={group.sections.some((section) => matching.has(section.id)) ? undefined : { display: "none" }}>
              <Text style={[styles.label, { paddingHorizontal: 4, paddingBottom: 4 }, wide ? { display: "none" } : null]} accessibilityRole="header">{group.title}</Text>
              {group.sections.map((entry) => {
                const open = wide ? entry.id === current : matching.has(entry.id) && (opened.has(entry.id) || single);
                const header = wide ? (
                  <View style={{ gap: 4 }}>
                    <SectionHeader title={sections[entry.id].title} icon={entry.icon} styles={styles} />
                    <Text style={styles.muted}>{sections[entry.id].summary}</Text>
                  </View>
                ) : (
                  <Tip styles={styles} accessibilityRole="button" accessibilityLabel={sections[entry.id].title} accessibilityState={{ expanded: open }} tooltip={`${open ? "Collapse" : "Expand"} ${sections[entry.id].title.toLowerCase()}`} onPress={() => toggle(entry.id)} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: styles.touch ? 56 : 48, paddingVertical: 12, paddingHorizontal: 4, borderRadius: 6 }}>
                    <View style={{ flex: 1, gap: 3 }}><Text style={styles.section}>{sections[entry.id].title}</Text><Text style={styles.small} numberOfLines={2}>{sections[entry.id].summary}</Text></View>
                    <FixedIcon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={c.foregroundMuted} />
                  </Tip>
                );
                // The header changes with the layout; the body keeps its place in the tree, so its state survives.
                return (
                  <View key={entry.id} style={[wide ? (open ? { gap: 16 } : { display: "none" }) : { borderTopWidth: 1, borderColor: c.border }, !wide && !matching.has(entry.id) ? { display: "none" } : null]}>
                    {header}
                    <View style={open ? (wide ? { gap: 16 } : { paddingTop: 4, paddingBottom: 20, gap: 16 }) : { display: "none" }}>{sections[entry.id].body}</View>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </View>
      {save.error ? <Text style={styles.danger}>{errorText(save.error)}</Text> : null}
    </View>
  );
}
