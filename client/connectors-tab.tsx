import { openExternalUrl, type PluginScreenProps, type PluginSurfaceProps, useRpc } from "@getpaseo/plugin/client";
import { copyText, Icon, SettingsSwitch, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { type Bot, type BotPatch, type Conversation, patchBotRpc } from "../shared/bots";
import { prepareDowngradeRpc } from "../shared/workflows";
import { type BotConnectors, CONNECTOR_NAMES, defaultHandleFor, type ConnectionStatus, type ConnectorKind, connectorsAcknowledgeRpc, connectorsConnectRpc, connectorsDisconnectRpc, connectorsStatusRpc, type Delivery, type InboxEntry, slackPairRpc, slackManifestRpc, slackManifestUpdatedRpc } from "../shared/connectors";
import { ConversationList } from "./conversations";
import { Badge, Button, Chip, errorText, Field, relativeTime, type Styles, Tip, useStyles } from "./ui";

const ICONS: Record<ConnectorKind, string> = { slack: "MessagesSquare", github: "GitPullRequest", jira: "SquareKanban" };
const PLACES: Record<ConnectorKind, { label: string; placeholder: string; help: string }> = {
  slack: { label: "Channel IDs", placeholder: "C0123ABCD, C0456EFGH", help: "Leave empty to answer in any channel the app is in. Direct messages always reach the bot." },
  github: { label: "Repositories", placeholder: "owner/repo, owner/other", help: "Up to 10. Botwise checks their issue and pull request comments every minute." },
  jira: { label: "Project keys", placeholder: "ENG, OPS", help: "At least one. Botwise checks issues updated in these projects every minute." },
};
const OUTCOME: Record<Delivery["outcome"], string> = { started: "Started a chat", continued: "Host accepted", queued: "Legacy queue record (send not confirmed)", "not-allowed": "Not allowed to ask", paused: "Bot paused", "no-bot": "No bot matched", failed: "Failed", ignored: "Ignored" };

function InboxRow({ entry, styles, navigation, refresh }: { entry: InboxEntry; styles: Styles; navigation: PluginScreenProps["navigation"]; refresh(): void }) {
  const acknowledge = useRpc(connectorsAcknowledgeRpc);
  const [reason, setReason] = useState("");
  const save = useMutation({ mutationFn: () => acknowledge({ id: entry.id, revision: entry.revision, reason }), onSuccess: refresh });
  const label = entry.phase === "pending" ? "Queued locally" : entry.phase === "accepted" ? "Host accepted" : entry.phase === "unknown" ? "Unknown: no automatic replay" : entry.phase === "rejected" ? "Rejected before handoff" : "Handoff in progress";
  return (
    <View style={[styles.listRow, { gap: 6 }]}>
      <Text style={styles.title}>{CONNECTOR_NAMES[entry.kind]} · {label}</Text>
      <Text style={styles.small}>{entry.thread} · accepted locally {relativeTime(entry.at)} · updated {relativeTime(entry.updatedAt)}</Text>
      <Text style={styles.small}>Event {entry.eventId}{"\n"}Message {entry.messageId}{"\n"}Agent {entry.agentId ?? entry.desiredAgentId}</Text>
      {entry.note ? <Text style={styles.body}>{entry.note}</Text> : null}
      {entry.event ? <Text style={styles.body}>{entry.event.text}</Text> : <Text style={styles.small}>Terminal message body expired after 48 hours.</Text>}
      {navigation ? <Button kind="quiet" size="small" label="Inspect native agent" styles={styles} onPress={() => navigation.openAgent({ agentId: entry.agentId ?? entry.desiredAgentId })} /> : null}
      {entry.acknowledged ? <Text style={styles.small}>Tracking acknowledged: {entry.acknowledged.reason}. The original effect is still unknown.</Text> : entry.phase === "unknown" ? (
        <>
          <Text style={styles.small}>Acknowledging releases tracking capacity and this thread. It does not resend, confirm delivery or stop work. Inspect the exact agent first. Unresolved message bodies remain on this computer until acknowledged.</Text>
          <Field label="Acknowledgement reason" styles={styles}>
            <TextInput accessibilityLabel="Acknowledgement reason" style={styles.input} value={reason} onChangeText={setReason} maxLength={2000} multiline />
          </Field>
          <Button kind="secondary" size="small" label={save.isPending ? "Acknowledging…" : "Acknowledge unknown tracking"} disabled={save.isPending || !reason.trim()} styles={styles} onPress={() => save.mutate()} />
          {save.error ? <Text accessibilityRole="alert" style={styles.danger}>{errorText(save.error)} Your reason remains here. Refresh the saved entry before trying again.</Text> : null}
        </>
      ) : null}
    </View>
  );
}

function howToAsk(kind: ConnectorKind, handle: string): string {
  if (kind === "slack") return `Start a DM with "${handle}" or mention the shared app followed by "${handle}". Reply in that thread to continue.`;
  if (kind === "github") return `Comment on an issue or pull request with a line starting "/${handle}".`;
  return `Comment on an issue with a line starting "/${handle}".`;
}

function splitList(text: string): string[] {
  return text.split(/[\s,]+/).map((part) => part.trim()).filter(Boolean);
}

function ConnectForm({ kind, styles, onDone }: { kind: ConnectorKind; styles: Styles; onDone(): void }) {
  const connect = useRpc(connectorsConnectRpc);
  const pairRpc = useRpc(slackPairRpc);
  const pairing = useQuery({queryKey:["bots","pair-slack"], queryFn:()=>pairRpc({action:"status"}), enabled:kind === "slack", refetchInterval:query=>query.state.data?.pair ? 2000 : false, gcTime:0});
  const pair = pairing.data?.pair;
  const setup = useMutation({mutationFn:pairRpc, onSuccess:(_,input)=>{
    if (input.action === "start") setFields({});
    if (input.action === "confirm") onDone();
    else void pairing.refetch();
  }, gcTime:0});
  const manifest = useRpc(slackManifestRpc);
  const toast = useToast();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [githubMode, setGithubMode] = useState<"gh-cli" | "token">("gh-cli");
  const slackManifest = useQuery({ queryKey: ["bots", "slack-manifest"], queryFn: () => manifest({}), enabled: kind === "slack" });
  const run = useMutation({
    mutationFn: () => {
      if (kind === "slack") throw new Error("Use Slack pairing.");
      if (kind === "github") return connect({ kind, mode: githubMode, ...(githubMode === "token" ? { token: (fields.token ?? "").trim() } : {}) });
      return connect({ kind, site: (fields.site ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, ""), email: (fields.email ?? "").trim(), token: (fields.token ?? "").trim() });
    },
    onSuccess: ({ status }) => {
      toast.show(`${CONNECTOR_NAMES[kind]} connected as ${status.as ?? "you"}`, { variant: "success" });
      setFields({});
      onDone();
    },
  });
  const input = (key: string, label: string, placeholder: string, secret = false, help?: string) => (
    <Field label={label} styles={styles} help={help}>
      <TextInput accessibilityLabel={label} style={styles.input} value={fields[key] ?? ""} onChangeText={(value) => setFields({ ...fields, [key]: value })} placeholder={placeholder} secureTextEntry={secret} autoCapitalize="none" autoCorrect={false} />
    </Field>
  );
  return (
    <View style={{ gap: 12, marginTop: 8 }}>
      {kind === "slack" ? (
        <>
          <Text style={styles.small}>1. Create a Slack app from this manifest (it turns on Socket Mode, so nothing needs a public URL). 2. Install it to your workspace and copy the Bot token (xoxb-). 3. Under Basic Information, create an app-level token with connections:write (xapp-). 4. Send the pairing code to your app in a direct message, then confirm your Slack member ID here.</Text>
          {slackManifest.isPending ? <Text style={styles.muted}>Loading Slack manifest…</Text> : null}
          {slackManifest.error ? (
            <View style={{ gap: 8 }}>
              <Text style={styles.danger}>Could not load the Slack manifest: {errorText(slackManifest.error)}</Text>
              <Button label="Retry manifest" styles={styles} disabled={slackManifest.isFetching} onPress={() => void slackManifest.refetch()} />
            </View>
          ) : null}
          {slackManifest.data ? (
            <View style={styles.row}>
              <Button kind="secondary" size="small" icon="Copy" label="Copy manifest" tooltip="Copy the app manifest; paste it when Slack asks how to create the app" styles={styles} onPress={() => void copyText(slackManifest.data.yaml).then(() => toast.show("Manifest copied", { variant: "success" }), (error: unknown) => toast.show(`Couldn't copy: ${errorText(error)}`, { variant: "error" }))} />
              <Button kind="quiet" size="small" icon="ArrowUpRight" label="Create the Slack app" tooltip={slackManifest.data.createUrl} styles={styles} onPress={() => void openExternalUrl(slackManifest.data.createUrl)} />
            </View>
          ) : null}
          {pair ? <View style={{gap:12}}>
            <Text style={styles.body}>Send this code to the Slack app in workspace {pair.team}. It expires in five minutes.</Text>
            <Text selectable style={styles.heading}>{pair.code}</Text>
            {pair.error ? <Text style={styles.muted}>{pair.error}</Text> : null}
            {pair.user ? <>
              <Text style={styles.body}>Member {pair.user} sent the code. Only confirm if this is your own member ID.</Text>
              <Button styles={styles} label="Confirm Slack owner" disabled={setup.isPending} onPress={()=>setup.mutate({action:"confirm",id:pair.id,user:pair.user!})} />
            </> : <Text style={styles.muted}>Waiting for your direct message…</Text>}
            <Button styles={styles} label="Cancel pairing" disabled={setup.isPending} onPress={()=>setup.mutate({action:"cancel",id:pair.id})} />
          </View> : <>
          {input("botToken", "Bot token", "xoxb-…", true)}
          {input("appToken", "App-level token", "xapp-…", true)}
          <Button label="Get pairing code" styles={styles} disabled={setup.isPending || pairing.isFetching} onPress={()=>setup.mutate({action:"start",appToken:fields.appToken?.trim() ?? "",botToken:fields.botToken?.trim() ?? ""})} />
          </>}
          {setup.error || pairing.error ? <Text accessibilityRole="alert" style={styles.danger}>{errorText(setup.error ?? pairing.error)}</Text> : null}
        </>
      ) : null}
      {kind === "github" ? (
        <>
          <View accessibilityRole="radiogroup" accessibilityLabel="How to sign in to GitHub" style={styles.row}>
            <Chip label="GitHub CLI login" tooltip="Use the account gh is logged in to on this computer" on={githubMode === "gh-cli"} styles={styles} onPress={() => setGithubMode("gh-cli")} />
            <Chip label="Personal access token" tooltip="Paste a classic token with the repo scope" on={githubMode === "token"} styles={styles} onPress={() => setGithubMode("token")} />
          </View>
          {githubMode === "gh-cli" ? <Text style={styles.small}>Uses the account gh is logged in to on this computer (gh auth login). Replies are posted as that account.</Text> : input("token", "Token", "ghp_…", true, "A classic token with the repo scope. Replies are posted as its account.")}
        </>
      ) : null}
      {kind === "jira" ? (
        <>
          {input("site", "Site", "yourname.atlassian.net")}
          {input("email", "Atlassian email", "you@company.com")}
          {input("token", "API token", "From id.atlassian.com, Security, API tokens", true, "Replies are posted as you.")}
        </>
      ) : null}
      <Text style={styles.small}>Tokens stay in a file on this computer that only you can read. Botwise never shows them again or sends them anywhere but {CONNECTOR_NAMES[kind]}.</Text>
      <View style={styles.row}>
        {kind !== "slack" ? <Button kind="primary" label={run.isPending ? "Connecting…" : `Connect ${CONNECTOR_NAMES[kind]}`} disabled={run.isPending} styles={styles} onPress={() => run.mutate()} /> : null}
      </View>
      {run.error ? <Text style={styles.danger}>{errorText(run.error)}</Text> : null}
    </View>
  );
}

function BotSettings({ bot, kind, styles }: { bot: Bot; kind: ConnectorKind; styles: Styles }) {
  const patchBot = useRpc(patchBotRpc);
  const queryClient = useQueryClient();
  const save = useMutation({ mutationFn: (patch: BotPatch) => patchBot({ botId: bot.id, patch, expectedUpdatedAt: bot.updatedAt }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["bots"] }) });
  const current = bot.connectors[kind];
  const defaultHandle = defaultHandleFor(bot.name);
  const handle = current?.handle || defaultHandle;
  const placesOf = (value: BotConnectors[ConnectorKind]) => (!value ? [] : "channels" in value ? value.channels : "repos" in value ? value.repos : value.projects);
  const [handleText, setHandleText] = useState(handle);
  const [placesText, setPlacesText] = useState(placesOf(current).join(", "));
  const [privateText, setPrivateText] = useState((current && "privateChannels" in current ? current.privateChannels ?? [] : []).join(", "));
  const write = (on: boolean, ownerCommands = bot.connectors.slack?.ownerCommands === true) => {
    const places = splitList(placesText);
    const next = kind === "slack" ? { on, ownerCommands, handle: handleText.trim() || defaultHandle, channels: places, privateChannels: splitList(privateText) } : kind === "github" ? { on, ownerCommands, handle: handleText.trim() || defaultHandle, repos: places } : { on, handle: handleText.trim() || defaultHandle, projects: places.map((key) => key.toUpperCase()) };
    save.mutate({ connectors: { ...bot.connectors, [kind]: next } });
  };
  return (
    <View style={{ gap: 10, marginTop: 8 }}>
      <SettingsSwitch label={`${bot.name} answers on ${CONNECTOR_NAMES[kind]}`} hint={howToAsk(kind, handle)} value={Boolean(current?.on)} onValueChange={(value) => write(value)} />
      {kind === "slack" && current?.on ? (
        <SettingsSwitch label="Allow owner commands" hint={`Send !${handle} help in a direct message. The connected owner can see tasks in Slack Home, subscribe to reports, monitor selected channels and confirm agent or review requests.`} value={bot.connectors.slack?.ownerCommands === true} onValueChange={(value) => write(true, value)} />
      ) : null}
      <Field label="Handle" styles={styles} help="The name people use to ask this bot.">
        <TextInput accessibilityLabel="Handle" style={styles.input} value={handleText} onChangeText={setHandleText} autoCapitalize="none" autoCorrect={false} maxLength={40} />
      </Field>
      <Field label={PLACES[kind].label} styles={styles} help={PLACES[kind].help}>
        <TextInput accessibilityLabel={PLACES[kind].label} style={styles.input} value={placesText} onChangeText={setPlacesText} placeholder={PLACES[kind].placeholder} autoCapitalize={kind === "jira" ? "characters" : "none"} autoCorrect={false} />
      </Field>
      {kind === "slack" ? (
        <Field label="Private channels" styles={styles} help={'Channel IDs where answers go to the person who asked, by direct message. Anywhere, a message with the word "private" or "dm" is answered that way too.'}>
          <TextInput accessibilityLabel="Private channels" style={styles.input} value={privateText} onChangeText={setPrivateText} placeholder="C0123ABCD" autoCapitalize="characters" autoCorrect={false} />
        </Field>
      ) : null}
      <View style={styles.row}>
        <Button kind="secondary" size="small" label={save.isPending ? "Saving…" : save.isSuccess ? "Saved" : "Save"} tooltip="Save the handle and places" disabled={save.isPending} styles={styles} onPress={() => write(Boolean(current?.on))} />
      </View>
      {save.error ? <Text style={styles.danger}>{errorText(save.error)}</Text> : null}
    </View>
  );
}

// Shown until the owner says their Slack app matches this version's manifest (direct messages and buttons need it).
function ManifestUpdate({ styles, onDone }: { styles: Styles; onDone(): void }) {
  const manifest = useRpc(slackManifestRpc);
  const updated = useRpc(slackManifestUpdatedRpc);
  const toast = useToast();
  const confirm = useMutation({ mutationFn: () => updated({}), onSuccess: onDone });
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      <Text style={styles.body}>Update Slack for App Home, reactions and file uploads. In your Slack app, open App Manifest, paste the new manifest, save and reinstall the app.</Text>
      <View style={styles.row}>
        <Button kind="secondary" size="small" icon="Copy" label="Copy manifest" tooltip="Copy the new app manifest" styles={styles} onPress={() => void manifest({}).then((data) => copyText(data.yaml)).then(() => toast.show("Manifest copied", { variant: "success" }), (error: unknown) => toast.show(`Couldn't copy: ${errorText(error)}`, { variant: "error" }))} />
        <Button kind="quiet" size="small" label={confirm.isPending ? "Saving…" : "I updated it"} tooltip="Hide this until the manifest changes again" disabled={confirm.isPending} styles={styles} onPress={() => confirm.mutate()} />
      </View>
      {confirm.error ? <Text style={styles.danger}>{errorText(confirm.error)}</Text> : null}
    </View>
  );
}

// Botwise 0.27.0 and older cannot read workspace requests; this removes them before going back to such a version.
function PrepareDowngrade({ styles }: { styles: Styles }) {
  const prepare = useRpc(prepareDowngradeRpc);
  const run = useMutation({ mutationFn: () => prepare({}) });
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.groupTitle}>Going back to an older Botwise</Text>
      <Text style={styles.small}>Before installing Botwise 0.27.0 or older, remove workspace requests from Changes to review for every bot: older versions cannot read them. Workspaces already started are not touched.</Text>
      <View style={styles.row}>
        <Button kind="quiet" size="small" label={run.isPending ? "Removing…" : "Prepare to downgrade"} tooltip="Remove every bot's workspace requests" disabled={run.isPending} styles={styles} onPress={() => run.mutate()} />
        {run.data ? <Text style={styles.small}>{run.data.removed === 0 ? "No workspace requests to remove." : `Removed ${run.data.removed} workspace request${run.data.removed === 1 ? "" : "s"}.`}</Text> : null}
      </View>
      {run.error ? <Text style={styles.danger}>{errorText(run.error)}</Text> : null}
    </View>
  );
}

export function SlackSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const styles = useStyles(theme, layout.compact);
  const read = useRpc(connectorsStatusRpc);
  const disconnect = useRpc(connectorsDisconnectRpc);
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["bots", "connectors"], queryFn: () => read({}), refetchInterval: 10_000 });
  const refresh = () => void client.invalidateQueries({ queryKey: ["bots", "connectors"] });
  const status = query.data?.connections.find((connection) => connection.kind === "slack");
  const pairRpc = useRpc(slackPairRpc);
  const options = useQuery({queryKey:["bots","slack-recovery"], queryFn:()=>pairRpc({action:"status"}), enabled:!!status?.connected});
  const recovery = useMutation({mutationFn:(enabled:boolean)=>pairRpc({action:"recovery",enabled}),onSuccess:()=>options.refetch()});
  const [confirm, setConfirm] = useState(false);
  const off = useMutation({ mutationFn: () => disconnect({ kind: "slack" }), onSuccess: () => { setConfirm(false); refresh(); } });
  return (
    <View style={{ gap: 16 }}>
      <Text accessibilityRole="header" style={styles.title}>One Slack app for all bots</Text>
      <Text style={styles.body}>Connect once on this computer. New bots join automatically. Manage handles, channels and owner commands in each bot’s Connectors tab.</Text>
      {query.isPending ? <Text style={styles.muted}>Checking Slack…</Text> : null}
      {query.error ? <Text style={styles.danger}>{errorText(query.error)}</Text> : null}
      {status?.error ? <Text style={styles.danger}>{status.error}</Text> : null}
      {status?.manifestOutdated ? <ManifestUpdate styles={styles} onDone={refresh} /> : null}
      {status?.connected ? (
        <View style={styles.card}>
          <Text style={styles.title}>{status.as} · {status.state}</Text>
          <Text style={styles.body}>Open the app’s Home tab in Slack to find bot handles. Start a direct message with a handle, then reply in the thread.</Text>
          <SettingsSwitch label="Recover missed direct messages" hint="From now on, check up to 24 hours of your messages after reconnecting. Commands and buttons are never replayed." value={options.data?.recovery ?? false} disabled={!options.data || recovery.isPending} onValueChange={enabled=>recovery.mutate(enabled)} />
          {options.error || recovery.error ? <Text accessibilityRole="alert" style={styles.danger}>{errorText(options.error ?? recovery.error)}</Text> : null}
          {confirm ? <Text style={styles.danger}>Disconnect Slack for every bot? This also removes Slack subscriptions.</Text> : null}
          <View style={styles.row}>
            {confirm ? <Button label="Cancel" styles={styles} disabled={off.isPending} onPress={() => setConfirm(false)} /> : null}
            <Button label={confirm ? "Disconnect for all bots" : "Disconnect Slack"} styles={styles} disabled={off.isPending} onPress={() => confirm ? off.mutate() : setConfirm(true)} />
          </View>
          {off.error ? <Text style={styles.danger}>{errorText(off.error)}</Text> : null}
        </View>
      ) : status ? <ConnectForm kind="slack" styles={styles} onDone={refresh} /> : null}
    </View>
  );
}

function ConnectorCard({ bot, status, styles, onChange }: { bot: Bot; status: ConnectionStatus; styles: Styles; onChange(): void }) {
  const disconnect = useRpc(connectorsDisconnectRpc);
  const [open, setOpen] = useState(false);
  const off = useMutation({ mutationFn: () => disconnect({ kind: status.kind }), onSuccess: onChange });
  const c = styles.colors;
  const name = CONNECTOR_NAMES[status.kind];
  const listening = bot.enabled && Boolean(bot.connectors[status.kind]?.on);
  const tone = status.state === "live" ? c.statusSuccess : status.state === "error" ? c.statusDanger : undefined;
  const stateLabel = !status.connected ? "Not connected" : status.state === "error" ? "Error" : status.state === "connecting" ? "Connecting" : listening ? "Listening" : "Connected";
  return (
    <View style={[styles.card, open ? { borderColor: c.accent } : null]}>
      <Tip styles={styles} hoverFill={false} tooltip={`${open ? "Hide" : status.connected || status.kind === "slack" ? "Show settings for" : "Connect"} ${name}`} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${name}. ${stateLabel}`} onPress={() => setOpen(!open)} style={(state) => ({ flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 8, opacity: state.hovered ? 0.85 : 1 })}>
        <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
          <Icon name={ICONS[status.kind]} size={16} color={c.foreground} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={styles.title}>{name}</Text>
          <Text style={styles.small} numberOfLines={2}>
            {status.connected ? `As ${status.as ?? "you"}${status.site ? ` · ${status.site}` : ""}${status.hint ? ` · token ${status.hint}` : ""}${status.lastEventAt ? ` · last message ${relativeTime(status.lastEventAt)}` : ""}` : "Connect once for all bots on this computer."}
          </Text>
        </View>
        <Badge label={stateLabel} tone={tone} styles={styles} />
      </Tip>
      {status.error ? <Text style={[styles.danger, { marginTop: 6 }]}>{status.error}</Text> : null}
      {status.kind === "slack" ? (
        <>
          <Text style={styles.small}>Manage the shared app in Paseo Settings → Plugins → Botwise → Slack.</Text>
          {open ? <BotSettings key={bot.updatedAt} bot={bot} kind="slack" styles={styles} /> : null}
        </>
      ) : open ? (
        status.connected ? (
          <>
            <BotSettings key={bot.updatedAt} bot={bot} kind={status.kind} styles={styles} />
            <View style={[styles.row, { marginTop: 8 }]}>
              <Button kind="quiet" size="small" label={off.isPending ? "Disconnecting…" : `Disconnect ${name}`} hint="Removes the token from this computer for every bot" disabled={off.isPending} styles={styles} onPress={() => off.mutate()} />
            </View>
            {off.error ? <Text style={styles.danger}>{errorText(off.error)}</Text> : null}
          </>
        ) : (
          <ConnectForm kind={status.kind} styles={styles} onDone={onChange} />
        )
      ) : null}
    </View>
  );
}

// Where people reach the bot: Slack, GitHub and Jira, connected straight from this computer by Botwise itself.
export function ConnectorsTab({ bot, conversations, styles, navigation, active = true }: { bot: Bot; conversations: Conversation[]; styles: Styles; navigation: PluginScreenProps["navigation"]; active?: boolean }) {
  const statusRpc = useRpc(connectorsStatusRpc);
  const [inboxPage, setInboxPage] = useState(0);
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ["bots", "connectors"], queryFn: () => statusRpc({}), refetchInterval: active ? 10_000 : false });
  const fromOutside = conversations.filter((conversation) => conversation.source === "env");
  const deliveries = (status.data?.deliveries ?? []).filter((delivery) => delivery.botId === bot.id || delivery.botId === null).slice(0, 15);
  const inbox = (status.data?.inbox ?? []).filter((entry) => entry.botId === bot.id || entry.botId === null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["bots"] });

  return (
    <View style={{ gap: 22 }}>
      <Text style={styles.muted}>People reach {bot.name} from Slack, GitHub and Jira. Botwise connects to them straight from this computer, so they work while Paseo is running and nothing else is needed.</Text>
      {status.isPending ? <Text style={styles.muted}>Loading connections…</Text> : null}
      {status.error ? <Text style={styles.danger}>{errorText(status.error)}</Text> : null}
      <View style={{ gap: 8 }}>
        {status.data && status.data.connections.length === 0 ? <Text style={styles.muted}>No connectors are available on this computer.</Text> : null}
        {(status.data?.connections ?? []).map((connection) => (
          <ConnectorCard key={connection.kind} bot={bot} status={connection} styles={styles} onChange={refresh} />
        ))}
      </View>

      <View style={{ gap: 6 }}>
        <Text style={styles.groupTitle}>What Botwise enforces for these chats</Text>
        <Text style={styles.body}>Only you, and people in {bot.name}'s Who can ask (Settings), can start or steer a chat. Messages from anyone else never reach the bot. Each Slack thread, GitHub issue or Jira issue gets one chat.</Text>
        <Text style={styles.body}>Conversational chats read memory but cannot change it, start workers or create automations. They run in a mode where every command, file change and reply waits for your approval in Needs you, so they need a Claude Code bot. Owner commands work separately. Botwise's reply tool posts only to the place the message came from, or by direct message to the person who asked when the message says private or dm, or the channel answers privately.</Text>
        <Text style={styles.body}>From Slack, {bot.name} can list your projects, its workspaces and what needs you. Only you can ask it to start a workspace or answer permission requests: those come to you by direct message with buttons, and only your clicks count. A workspace starts only after you approve it, here in Changes to review or in Slack.</Text>
        <Text style={styles.small}>Durable acceptance begins only when a message is committed to the local inbox. Slack transport acknowledgement happens earlier and does not mean local acceptance. GitHub and Jira use a 24-hour lookback with bounded pages and comment windows, not guaranteed eventual retrieval. Messages may be lost before local acceptance. A paused bot rejects messages.</Text>
        <Text style={styles.small}>Limits: 20 unresolved messages per thread, 200 overall, plus 200 terminal records. Terminal bodies expire after 48 hours; unresolved bodies remain owner-only until acknowledged. Host acceptance does not confirm completed work or an external reply.</Text>
      </View>

      <PrepareDowngrade styles={styles} />

      <View style={{ gap: 8 }}>
        <Text style={styles.groupTitle}>Local inbox · {inbox.length}</Text>
        <Button kind="quiet" size="small" label={status.isFetching ? "Refreshing…" : "Refresh saved inbox"} disabled={status.isFetching} styles={styles} onPress={() => void status.refetch()} />
        {inbox.length === 0 ? <Text style={styles.muted}>No locally accepted messages yet.</Text> : null}
        {inbox.slice(inboxPage * 10, inboxPage * 10 + 10).map((entry) => <InboxRow key={entry.id} entry={entry} styles={styles} navigation={navigation} refresh={refresh} />)}
        {inbox.length > 10 ? <View style={styles.row}>
          <Button kind="quiet" size="small" label="Previous messages" disabled={inboxPage === 0} styles={styles} onPress={() => setInboxPage(inboxPage - 1)} />
          <Text style={styles.small}>Page {inboxPage + 1}</Text>
          <Button kind="quiet" size="small" label="Next messages" disabled={(inboxPage + 1) * 10 >= inbox.length} styles={styles} onPress={() => setInboxPage(inboxPage + 1)} />
        </View> : null}
      </View>

      <View style={{ gap: 8 }}>
        <Text style={styles.groupTitle}>Recent messages · {deliveries.length}</Text>
        {deliveries.length === 0 ? <Text style={styles.muted}>None yet.</Text> : null}
        {deliveries.map((delivery) => (
          <View key={delivery.id} style={[styles.listRow, { gap: 2 }]}>
            <Text style={styles.small}>
              {CONNECTOR_NAMES[delivery.kind]} · {delivery.where} · {delivery.from} · {relativeTime(delivery.at)} · {OUTCOME[delivery.outcome]}
            </Text>
            <Text style={styles.body} numberOfLines={2}>
              {delivery.text}
            </Text>
            {delivery.note ? <Text style={styles.small}>{delivery.note}</Text> : null}
          </View>
        ))}
      </View>

      <View style={{ gap: 8 }}>
        <Text style={styles.groupTitle}>Chats started from outside · {fromOutside.length}</Text>
        <ConversationList conversations={fromOutside} styles={styles} navigation={navigation} empty="None yet." />
      </View>

    </View>
  );
}
