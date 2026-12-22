# botwise-paseo-plugin

Requires Paseo 0.21.1 or later. An awaited follow-up to an existing Home Chat resolves after the daemon accepts it into its queue, not after the bot finishes. A failed or uncertain acceptance is reported without retrying. Connector scheduling and item-answer boolean results retain their existing contracts.

Botwise is a Paseo plugin for named bots with plain-file instructions and memory, numbered items with questions and suggested replies, automations, look around, nightly memory upkeep, workers in git worktrees, and its own Slack, GitHub and Jira connectors. What it does for the user is in `OVERVIEW.md`.

## Workflow operations

Botwise's shared controls follow Paseo 0.19.1 geometry and public theme colors. Forms use the host's exported native input/scroll wrappers. That SDK does not export general buttons, segmented controls or status badges, so those remain one shared compatibility layer rather than private host imports. Exact host interface-size preferences and wide-web touch detection are not available through the public plugin theme/layout contract. Destructive actions retain a danger-outline treatment because the host's destructive foreground/background tokens are not public.

Botwise opens with Inbox, Runs, Workflows and Bots. Inbox gathers bot questions, native approval requests, proposed changes, workflow decisions and uncertain execution. Bot pages open with a header showing the bot's state and four counts, then one row of tabs: Work, Chats, Automations, Knowledge (instructions, memory, Skills, Tools) and Settings (workers, look around, items, notifications, approvals, who can ask, Connectors, pause, delete). Older Skills and Connectors links still open the right place.

Workflows are owner-authored guided definitions, separate from legacy automations. Add bot tasks, explicitly authorized executable/argument steps, or owner decisions; connect prerequisites with success-only or ended policies. List inputs can map a step over up to 20 ordered items. Joins wait for every current instance. A run freezes its definition, effective inputs, bot instructions, enabled Skill text and launch settings. Existing automation dependencies keep their original ended-prerequisite meaning.

The owner can pause new admission, request cancellation, retry a confirmed failed attempt using the next configured fallback bot, or rework a whole step and its descendants within the configured cycle limit. Rework retains history and invalidates old gate choices. Unknown execution never replays automatically. Acknowledgement records an inspection note, not success or termination proof; it does not unlock replay or dependent work while termination remains unconfirmed.

### Execution limits

- Admission quotas reserve configured token/cost estimates before starting an attempt; they are not actual usage measurement or hard billing caps. Concurrency and attempt counts are enforced separately. Reservations are not automatically refunded. The host-wide protected-attempt limit is eight.
- Non-worktree bot steps support Claude plan mode only, excluding permission-relaxing saved options. Other supported providers require a fresh worktree from the frozen Git commit. Worktrees and plan-mode rules are not operating-system sandboxes. Other plugins and native tools have independent authority.
- Native workflow execution currently permits initial interactive creation only. Interactive resume, refresh and import fail closed because the host open hook cannot verify every saved runtime setting. Interrupted attempts remain unknown; no seamless restart claim is made. History opens remain available.
- Trusted script steps require macOS or Linux process-group support, an absolute executable, at most 32 literal arguments, explicit authorization, a 1-3600-second timeout, bounded JSON stdin and 64 KB combined output. No shell interpolation or runtime software download occurs. They run with the host user's authority and can access that user's resources. Remaining descendants are terminated before completion; unavailable cleanup proof yields unknown, never success. A script that deliberately escapes its process group is outside this lifecycle guarantee.
- Scheduled starts use saved input defaults. Failed preparation is recorded per occurrence and not automatically retried; Inbox and Runs show the failure. Manual replacement starts require explicit owner action.
- Records live under `pipelines/` in Botwise's data root. Definitions and runs are versioned, revision-checked private files. Limits are 100 definitions, 1000 runs and 1000 start-failure records; no unresolved history is silently deleted. At capacity, creation fails visibly.

Workflow code is in `shared/pipelines.ts`, `shared/pipeline-rpc.ts`, `server/pipeline-engine.ts`, `server/pipeline-store.ts`, `server/pipeline-runtime.ts`, `server/pipeline-rpc.ts` and `server/pipeline-script.ts`. No workflow launch, approval or management tool is exposed to agents by Botwise. This is an application boundary, not protection from same-user programs with filesystem or daemon access.

With Morphise 0.114.0 or later selected on desktop/web, Bots uses its ordered bottom slot. Set the position in Morphise settings under Sidebar > Bottom sections. Without that slot, Botwise retains its normal placement. Native placement is unchanged.

## Credits and licenses

The 24 template definitions (`shared/templates.ts`), the template skills (`server/template-skills.ts`) and the adapted bot rules (`server/prompt.ts`) come from Orca, MIT licensed; the licence is in `assets/orca/LICENSE`. The bot pictures (`client/avatars.ts`) are drawn for Botwise. The provider marks (`client/provider-icons.ts`) are adapted from Paseo's own icons, Apache 2.0; the licence is in `assets/paseo/LICENSE`.

## Ownership

| Owner | Owns |
| --- | --- |
| This plugin | Bot records and files (bot.json, SOUL.md, MEMORY.md, items.json, automations.json, suggestions.json, memory-history.json, skills/, proposals.json, delegations.json), the instruction hook, the bot tools, the scheduler (automations, look around, tidy memory), the Botwise screens, the Slack, GitHub and Jira connectors (`server/connectors/`) |
| Paseo | Agents, chats, permissions, workspaces and worktrees |

An agent is bound to a bot by agent metadata `botwise: { botId, source?, thread? }`. `thread` is set only on chats a connector starts. The source decides what it gets (`shared/bots.ts`, `BINDING_SOURCES`):

| Source | Started by | Instructions | Tools |
| --- | --- | --- | --- |
| `app` (or none) | You, an automation, the composer picker, delegated specialist task | bot rules, SOUL.md, enabled MEMORY.md | items, enabled memory, Skills, reviewed management, named-bot delegation and workers |
| `env` | A connector (Slack, GitHub, Jira) or an agent created with `PASEO_BOT` | bot rules, read-only memory | items; connector chats also get `bot_reply` and run in Claude `default` mode (Codex has no mode that asks first, so it cannot take connector chats) |
| `look` | Look around | read-only look around | `bot_suggest`; provider read-only mode; any write request is denied |
| `tidy` | Tidy memory | tidy framing | none; output validated before it is written |
| `worker` | `bot_worker_start` | none | none |

The scheduler runs inside the plugin server process. It takes the daemon connection the plugin process shares with every handler, from the first hook, RPC or subscription call; the sidebar pings it when the app opens.

Private Skills and reviewed changes are in `server/skills.ts`, `server/proposals.ts`, `server/workflow-tools.ts` and `server/workflow-rpc.ts`; shared contracts are in `shared/workflows.ts`. Delegations use `server/delegations.ts`. Applying proposals are claimed before mutation and become uncertain on restart; uncertain operations are never replayed. Unresolved proposals are retained independently of terminal-history pruning. Skill imports copy one bounded text file and never execute supporting code.

`memoryEnabled` controls Botwise prompt injection, agent writes and cleanup, not independent plugin tools or existing chat history. Cleanup commits check the original note revision and an invalidation token, including off/on cycles. Memorise availability reads its documented status file only; no shared-memory backend or copying is implemented.

Automation `status` retains its older four-value vocabulary. Optional `outcome` records truthful task lifecycle states; absence means a legacy launch record, not completion proof. Home runs track delivery only. Restart marks unobserved active task tracking unknown, without replay. New-agent settings are built by `server/providers.ts`; source-restricted connector/background paths do not inherit these overrides.

## Bots section (open bot chats)

The standalone Botwise navigation entry uses Paseo's standard icon-and-label sidebar row in normal view. It opens the Bots screen without adding an inline attention list or subtitle. Morphise keeps its existing attention block, avatars, counts, and folding behavior; its chat section remains separate.

The Bot chats section is shown only inside Morphise's desktop/web sidebar view. It stays hidden in Paseo's normal sidebar, other plugin sidebar views, and native clients. Its desktop heading, avatar rows, status badges, and shortcuts use the presentation from Botwise 2.16.0. Switching away from Morphise hides the section again. Botwise's own screens and other entry points remain available.

`client/bot-chats.tsx` is a second sidebar header item, fed by `botwise.chats` using the attention feed's shared live agent observation. A device setting selects attention or recency ordering. Sorting happens before the sidebar cap, independently for each subscriber. All returned chats scroll immediately inside a viewport measured from five rows, capped to 50% of the window. Sidebar items cannot open a chat, so a row opens the `open-chat` screen, which calls `navigation.openAgent`.

Rows read each chat's workspace (branch, name, line counts) from the app's own state with `useWorkspace`, and the bot's latest message from the chat's timeline (`client/chat-preview.ts`), refetched when the chat's `updatedAt` changes. Hover tooltips come from `client/tooltip.ts` (web only, none on touch screens).

Chat status uses native attention fields and execution state. Initializing and running both show Working with the same indicator; a chat with no turn running that waits on background work or agents it started shows Waiting, drawn like Working, and counts as working, never as needing you; other chat states are Needs input, Failed, Unread result and Idle / Done. Permission takes precedence; acknowledged errors become settled rather than permanently failed. One feed/model drives sidebar text, indicators and counts. Native agent snapshots and updates refresh it without waiting for polling or lifecycle hooks. One shared observation runs while sidebar subscribers exist, reconciles updates during initial pagination, replaces snapshots after reconnect, and releases on last departure. The 15-second timer refreshes Botwise-owned bot/item files, not agent state. Observation errors are logged; the next lifecycle/file refresh reestablishes a terminally failed observation. During disconnection or recovery the displayed state is not a live guarantee. Attention-first sorting preserves unread results. Provider/model stay in the tooltip. Indicators are Morphise's mini spinners: 900ms per turn for Starting, Working and Waiting in Morphise's blue (`statusMarkColor`; status text keeps the theme accent for contrast), 2400ms for Needs input, Failed and Unread, and no mark for Idle / Done, with reduced-motion support. Spinners are 8px (7px on a picture under 24px); a chat row's spinner sits on its bot picture's lower-right corner in a 2px disc of the sidebar surface (`--colors-surface-sidebar` on web, `surface0` on native), as Morphise places a row's spinner on its source tile. No Morphise installation or preference access is required.

On web, `client/rail-lift.ts` accepts only a `plugin-sidebar-view` containing `morphise-sidebar-root`, preferring its ordered `morphise-bots-slot`. Without that slot it uses the Morphise view itself. The body starts hidden and is revealed only after valid placement; other views and rails are not accepted. Replacing or removing the view hides or relocates the existing body; unmount restores React's original parent. Chat actions anchor to their own row, not the original sidebar-header contribution. The menu opens below the row when space permits, flips above near the window bottom, closes on outside press or external scroll, and supports arrows, Home/End and Escape with focus restoration. Botwise's core features still work without Morphise, but the Bot chats sidebar section does not appear there.

## Develop

Background automation runs use fresh hidden agents and deliver their tracked turn's report to Home Chat. Completion claims delivery inside the serialized automation store; ambiguous sends and interrupted delivery remain uncertain and are never replayed automatically. Accepted sends archive the run agent; archive errors retain sent status. Newly created Home Chats are hidden but accessible through Botwise, while existing ones are reused. Tool injection must be enabled in Paseo for Botwise tools to reach agents.

Before reloading/updating the plugin, wait for tracked runs and deliveries to finish: startup recovery intentionally marks active tracking unknown. Back up the entire Botwise data folder before upgrading. Do not run old and new plugin writers against the same folder. Before downgrading below 2.12.0, preserve the new worker, connector and run intent/evidence records separately and prefer restoring the complete pre-upgrade backup; older writers can strip optional fields. Acknowledging unknown tracking releases capacity only, never proves success or stops an execution. Before downgrading below 2.9.0, convert every background run mode in both automations.json and automation-save proposals in proposals.json (including applied/rejected history) to a supported mode. Review those conversions before installing old code; changing automations alone is insufficient.

## Reliable work records

"Its own workspace" automations (`runIn: "workspace"`) get one hidden workspace each, named `<bot name> · <automation name>`, recorded in `bot.json` under `automationWorkspaces`. Every run is a new foreground tab there; tabs are never archived by Botwise. Before 2.29.0 the stored values were `"new"` and `"week"`; both are read as `"workspace"`, and the next save of the bot's automations writes `"workspace"`. A saved workspace that is missing, archived or in another folder is replaced and the old one keeps its tabs; one whose metadata names another bot or automation fails the run without creating anything. Creation is serialized per bot within one process. Interrupted creation can leave an empty workspace; inspect rather than assume exactly-once creation. The run's first message is only a label (`<automation> · Mon D, HH:MM` in the schedule timezone); the task goes into the agent's `config.systemPrompt`, which claude, codex and opencode add to their own instructions and keep for the chat's life. The instructions tie "do the task now" to that label, so a later follow-up does not repeat the run. A webhook body is never put in those instructions: it stays in the visible message, labelled as data. Other bot chats (started in Botwise, connector threads, delegated tasks) are tabs in a hidden `<bot> · Chats` workspace (`chatsWorkspaceId`), and each worker has its own hidden worktree workspace. The Bots sidebar folds tab runs of one automation into one row; the scan reads the newest 1,000 agents, which at 4 runs a week is about 4.8 years of runs alone.

Recurrence controls include hourly intervals/minute offsets, daily time, weekdays, selected weekly days, monthly date, yearly month/date and custom cron. Rich presets compile to the existing cron format without migration. Hour intervals follow clock hours anchored at midnight, not elapsed time. Missing monthly dates and non-leap February29 dates are skipped. Next-run lookup includes leap-day schedules. Switching presets keeps drafts; unsupported custom expressions remain intact until explicitly changed. Server validation rejects malformed cron before saving.

The owner can choose an existing relative Folder for workspace and background runs. Save and dispatch canonicalize it and reject missing folders, files, traversal, absolute paths and symlinks outside the bot root; no fallback starts work in the root. Home Chat cannot use a folder. A folder change gives the automation a new workspace in the new folder. Bot proposals cannot set or clear the owner-selected folder. The bot can see the folder in its automation listing.

Folder selection is not a sandbox. It does not itself prevent access to other directories, editing settings or using another tool for network access. Configure and verify complete provider permission rules for each job folder; parent-directory rule inheritance must not be assumed. Filesystem changes between validation and provider startup remain a race limitation. No provider settings are written by Botwise. On downgrade, older writers can drop folder fields and resume at the bot root, potentially under different rules: export settings first and pause affected automations until the intended policy is restored. Old weekly mappings retain their original Monday-only shape for load compatibility.

Run after is an owner-only editor setting with up to five same-bot prerequisites. It replaces the dependent's clock trigger, keeping that schedule as an inactive fallback. Every prerequisite must have a newer scheduled slot than the dependent's last consumed slot (or creation time), and its latest scheduled run must be ended. Failed/canceled/skipped runs count; unknown, paused, missing or manual-only prerequisites do not. The newest prerequisite slot identifies the dependent's occurrence. Scheduler readiness and serialized admission both check it, so concurrent ticks cannot start it twice. This defines cycles by progress of all prerequisites, not an arbitrary shared calendar period; mixed cadences wait for each to advance. Chains do not guarantee files are correct or present.

Since 2.29.0 a chain has no same-week or same-timezone rule: there is no shared dated workspace to pair. Latest-only readiness does not backfill an older completed batch after a newer prerequisite attempt exists; it fails closed. Changing or clearing dependencies invalidates a previously selected scheduler dispatch before admission.

Self references, duplicates, unknown/cross-bot IDs, cycles and Home Chat prerequisites are rejected. Referenced prerequisites cannot be deleted or changed to Home mode until dependencies are removed. Bot tools can list the chain but cannot set it. More than20 newer manual records can prune old scheduled evidence; missing evidence blocks chaining. Startup leaves interrupted prerequisites unknown without replay. Clearing Run after resumes the saved clock schedule. Before downgrading below2.15.0, export each dependency list and deliberately choose the desired fallback behavior: older writers can strip after and restore clock triggering. Never share a writable root between versions.

Before downgrading below 2.13.0, convert every weekly-workspace mode to `new` in both automations and automation-save proposals, including historical proposals. Older code cannot parse `week` and may fail startup recovery for all bots. Back up/export weekly mappings before downgrade; older writers can strip them. Existing Home/new/background behavior is unchanged.

Before downgrading below 2.29.0, rewrite `"workspace"` back to `"week"` in each bot's `automations.json` (older code cannot parse `"workspace"`, and the read fails loudly):
`cd ~/.paseo/plugin-data/botwise/bots/<bot> && cp -n automations.json automations.json.pre-rollback && jq 'map(if .runIn == "workspace" then .runIn = "week" else . end)' automations.json.pre-rollback > automations.json`. Rows that were `"new"` before the upgrade also become `"week"`, because the upgrade does not keep the old value; edit them after the downgrade. Do the same for automation-save proposals, in the same folder:
`[ -f proposals.json ] && cp -n proposals.json proposals.json.pre-rollback && jq 'map(if .change.runIn == "workspace" then .change.runIn = "week" else . end)' proposals.json.pre-rollback > proposals.json`. Older code ignores `automationWorkspaces` and `chatsWorkspaceId`, and the hidden workspaces stay until archived by hand.

Item mutations validate the complete next snapshot before saving. Closing an item is separate from checking its deliverable: optional evidence records individual passed, failed or unchecked criteria and whether the assertion came from the owner or bot. Bot-reported evidence is never independent verification. Editing requirements or reopening invalidates the old evidence. Closing or cancelling an item does not stop linked workers.

Automations reserve capacity before native dispatch. Existing schedules allow overlap by default; choose Skip while active to prevent another active or unknown attempt for that schedule. Each bot admits at most 20 active/unknown automation attempts. Unresolved execution and delivery records survive terminal-history trimming. Home tracks dispatch acceptance, not the reused chat's task completion. Runs shows saved identities, milestones, full uncertainty notes and native-agent links. Usage is unknown unless supplied by the host; Botwise enforces count limits, not token or monetary budgets.

Worker attempts save desired native identity before creation, then atomically link accepted work to its item. Uncertain attempts are not relaunched. Refresh exact identity only inspects the native record. Explicit acknowledgement preserves the warning while releasing tracking capacity. Limits are eight protected attempts per item and 32 per bot.

First Home Chat creation also saves a desired identity before the host call. After an uncertain initial handoff, recovering the chat link does not prove its first prompt was absent. Home blocks further prompts until explicit acknowledgement after inspecting that exact chat. The acknowledgement records uncertainty, does not resend the original prompt, and does not claim it succeeded.

Automatic memory cleanup removes later byte-identical fact lines only. It does not merge, rewrite or remove distinct facts, provenance or constraints, and makes no model call. Revision checks, history and Undo remain in place. Semantic changes use the explicit memory editor. Skills remain bounded text loaded lazily; the enabled catalog includes a compact derived purpose description, never disabled Skill content.

```bash
npm install
npm run typecheck
npm test
paseo plugin reload botwise
paseo plugin logs botwise
```

Server code is in `server/`, client screens in `client/`, shared contracts in `shared/bots.ts`.

The data folder is found by resolving `PASEO_HOME` through `@getpaseo/server/daemon-control`, the same way the Memorise plugin does. The plugin API offers no data folder, so this relies on the daemon's package layout. If a Paseo update moves it, the plugin fails at its first bot operation with "@getpaseo/server/daemon-control has no resolvePaseoHome; this Paseo version is not supported".

## Connectors

`server/connectors/` holds one file per service plus the router and the credential vault:

- `slack.ts`: Socket Mode (`apps.connections.open`, then a WebSocket; every envelope is acknowledged), the app manifest, event filtering, `chat.postMessage`, `chat.update`, direct messages (`conversations.open`) and button clicks (`interactive` envelopes).
- `github.ts`: `GET /repos/{o}/{r}/issues/comments?since=` per listed repo, with ETags; a line starting `/<handle>` asks a bot.
- `jira.ts`: `POST /rest/api/3/search/jql` for issues updated in the listed projects, then `GET /rest/api/3/issue/{key}/comment`; replies in Atlassian Document Format.
- `router.ts`: picks the bot, checks Who can ask (exact, per service), rate limits new chats (10 per sender and 30 per connector per hour), and starts or continues one chat per thread.
- `vault.ts`: `<data>/connectors/credentials.json` and `state.json`, both mode 0600. Tokens never reach the client, a prompt or a log.
- `manager.ts`: the Slack socket, the 60 s poll loop, replies (public or by direct message) and connect/disconnect. Button clicks are checked against the connected team and the owner's member ID, then handed to `server/slack-actions.ts`.

`server/slack-tools.ts` adds `bot_paseo_status`, `bot_request_workspace` and `bot_offer_approvals` to connector chats. A workspace request is a `workspace` proposal (`server/proposals.ts`); approving it in Paseo or by button runs `applyWorkspace` in `server/workflow-rpc.ts`, which creates the workspace and its agent with idempotency keys and binds the agent as a `slack-workspace` source (no Botwise instructions, tools or MCP servers).

`bot_reply` posts only when the vault's thread map says this exact agent was started for that thread; the agent's metadata alone is not trusted. Each reply waits for the owner's approval (it could carry what the bot read), at most 10 per thread per hour. Accepted incoming events and seen identities share a durable journal commit. Each thread dispatches in order after rechecking account and sender scope; existing chats use awaited native queue acceptance. Host acceptance is not turn completion or an external reply. Interrupted sends/creates become unknown and are never automatically replayed; diagnostics allow explicit tracking acknowledgement. Botwise's own GitHub and Jira comments are recorded as seen, and lines starting with `/` in replies are neutralized, so a reply never wakes a bot.

The journal guarantee begins at local acceptance, not transport receipt. Slack acknowledges envelopes before application persistence; precommit loss remains possible. GitHub/Jira use bounded 24-hour lookback and page/comment windows, so missed history outside those windows is not guaranteed to catch up. Pending records are bounded; full capacity refuses new acceptance instead of deleting unresolved work. Journal files are owner-only and store bounded message text for dispatch; diagnostics/logs do not expose credentials.

Verified live on a test daemon: GitHub connect through the `gh` login and a poll of a real repo (ETag stored, no posts). Slack and Jira were not run against real accounts (no workspace or site available); they are covered by unit tests against the documented payloads.

## Agents started with PASEO_BOT

Any agent created with the environment variable `PASEO_BOT=<botId>` (for example by a script, or a Paseo Hub trigger you write yourself) is bound to that bot as an `env` chat: bot rules, read-only memory, item tools only. Botwise no longer generates Hub trigger files; its own Slack, GitHub and Jira connectors replace them.

## Remove

`paseo plugin remove botwise` stops the plugin and keeps this folder and the bot files. Agents bound to a bot keep their metadata and stop receiving bot instructions the next time they open.
