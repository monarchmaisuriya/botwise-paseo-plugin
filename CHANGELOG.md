# Changelog

## [0.35.0] - 2026-12-30

- Send `/learn` after completed work to propose a reviewed Skill. Attach a specialist in an interactive bot chat. Delegation now requires a separate foreground bot chat and is one hop only.
- Save a Claude team, ask a question, and review its discussion and combined result. Team rounds use read-only workflows.
- Manage native app access and share Skill and MCP snapshots with chosen bots. Start a new chat in Apps or Library to use them. Reload older connector editors before saving.
- Record a microphone on desktop or web, download WAV, and review local English transcripts and checklists. Transcription needs a Mac host with Swift and installed speech assets.
- Before downgrade: drain work, close library sessions, back up Botwise and isolate team runs (request keys starting with `team:` in `pipelines/runs`) from older versions that do not filter them.

## [0.34.0] - 2026-12-30

- **Reload Paseo before editing Today.** Older settings requests are rejected to prevent stale preferences from restoring access. All new options start off.
- **Multi-bot capture:** enable commitments independently on each bot with memory. Choose Suggest implied commitments to have Claude identify possible work in new direct owner messages. Review the source before accepting.
- **Feedback and specialists:** accepting, correcting or dismissing suggestions adjusts local topic rankings. Reset feedback at any time. Specialist suggestions explain the match and open the bot without sending a task.
- **Private briefings:** select GitHub pull requests, Jira tickets, recent direct messages or project updates under Inbox → Today → Manage priorities. Selected excerpts go to Claude. Drafts show source references and gaps.
- **Chat model:** choose another model from the same provider or set a one-time backup for a confirmed rate limit. The next message uses the new model. Failed prompts are not replayed.
- **Downgrade:** disable new options, clear backups, reduce capture to one bot, drain calls and back up data before returning to v0.33.0.

## [0.33.0] - 2026-12-30

- **Commitments:** capture dates like Friday or tomorrow at 3 pm. Dates without a time use 5 pm on the host. Move or cancel a matching commitment within the same chat.
- **Private AI drafts:** opt in under Inbox → Today → Manage priorities. The local Claude CLI receives the title and deadline. Drafts stay private, with up to ten attempts per host per UTC day.
- **Slack setup:** pair by sending a five-minute code in a direct message and confirming the member ID locally. Existing connections remain valid.
- **Slack messages:** opt in to recover up to 24 hours of owner DMs after enrollment. Rapid thread replies are grouped. Forwarded text and Slack voice transcripts are treated as context. Commands and buttons are not replayed from history.
- **Workflow fallback:** opt in to one automatic switch to the first backup bot on a confirmed rate limit for read-only Claude steps. Writable steps and interactive chats are excluded.
- **Downgrade:** drain pending batches, back up data and disable new options before using an older version.

## [0.32.0] - 2026-12-29

- **Opt-in pilot:** use an owner session on Paseo 0.23.0. Open Inbox → Today → Manage priorities. Existing bots are not enrolled automatically.
- **Commitments:** add deadlines manually or capture explicit UTC promises from direct owner messages for one memory-enabled bot. Private template drafts appear in the last 24 hours. Edit dates or cancel manually.
- **Today:** rank priorities across bots, snooze for an hour and optionally share titles on the owner’s Slack Home. Slack may retain published titles.
- **GitHub checks:** watch a pull request from a background schedule. The first check saves a baseline. Unchanged checks skip model calls. Repeated read failures slow checks or pause the schedule until a successful probe.
- **Specialist reviews:** route failed checks to one approved read-only Claude workflow. Limit automatic reviews to two per host per UTC day, one outstanding at a time.
- **Downgrade:** back up data, drain active work and remove watched schedules before using an older version. Older versions cannot enforce watch conditions.

## [0.31.0] - 2026-12-29

- **Shared Slack setup** lives in Paseo Settings → Plugins → Botwise → Slack. New bots get unique handles and join automatically. Existing bots keep their settings. Owner commands still require opt-in. Ordinary Slack chats require Claude Code.
- **Slack Home** lists bot handles for the owner. Start a direct message with a handle and reply in its thread to continue. Each new top-level message starts a separate chat and counts toward chat limits. Ambiguous messages prompt authorized senders privately.
- **Disconnecting Slack** removes subscriptions for all bots. The shared settings screen asks before disconnecting.

## [0.30.0] - 2026-12-26

- **Slack App Home** shows agents, tasks and waiting approvals. Follow a chat in a private thread, receive completion and failure notices or schedule standups, weekly build reports and pending task summaries.
- **Remote work** starts Claude, Codex or OpenCode in a separate worktree. Confirm launches, stops, resumes and redirects in a direct message. Attach PNG or JPEG screenshots and UTF-8 documents to launch or redirect requests. Codex auto mode can edit files and run commands.
- **Pull requests** show changes and CI results for configured GitHub repositories. Confirm a reviewer request before Botwise sends it.
- **Selected channels** support incident and action alerts, unanswered question reminders and owner pushpin reactions that create tasks.
- **Setup** uses Slack Socket Mode without Paseo Hub. Apply the updated manifest and reinstall the Slack app for Home, reactions and files. Verify your member ID, then enable **Allow owner commands** under the bot’s Slack connector. This setting defaults to off. Send `!reporter help` using your bot’s handle.
- **Downgrade** only after draining active work and backing up Botwise data. Earlier versions can drop Slack settings and subscriptions.

## [0.29.0] - 2026-12-22

- **One workspace per automation, a new tab per run**: "Runs in" now has three choices: Home Chat, **Its own workspace**, and In the background. Its own workspace replaces both "A new chat each time" and "This week's workspace": each automation gets one hidden workspace named after the bot and the automation, and every run opens there as a new tab, kept until you close it. Saved automations using either old choice switch to it automatically.
- **No task text in runs**: a run's first message is a short label such as `Weekly Build Update · Dec 28, 09:00`. The task goes into the chat's hidden instructions, and a later question in an old run's tab does not redo it. Home Chat automations still show their task. A webhook body stays visible, labelled as data.
- **One sidebar row per automation**: the Bots sidebar shows each automation's runs as one row, titled with its name, showing the run that needs you first. Its menu opens the workspace and lists the workspaces of older runs, including the dated weekly ones. Pin and rename apply to the whole row.
- **Botwise chats stay out of Paseo's workspace list**: chats started in Botwise, from Slack or GitHub threads, and delegated tasks open as tabs in a hidden "<bot> · Chats" workspace; each code worker opens in its own hidden worktree workspace. Reach them from the Bots sidebar. Approved Slack workspace requests stay visible, as before.
- **Run after** no longer requires the same week or timezone for every automation in a chain.
- **Simpler automation editor**: Name, What it does, When, Timezone and Runs in come first; Folder, Works on item, Webhook, Run after, Overlapping runs and the run's model sit under **More options**, which opens by itself when any of them is set. Labels: **Resume** (was Turn on), **Model** and **Permissions** in bot settings, **Same as bot** for an automation's model, and Skills are "Instructions the bot reads when they fit".
- **Downgrading below 0.29.0**: older versions cannot read `"workspace"`. Before downgrading, run the command in README ("Before downgrading below 0.29.0") for each bot; it rewrites `"workspace"` to `"week"` in `automations.json` and `proposals.json`, keeping a `.pre-rollback` copy.

## [0.28.2] - 2026-12-21

- **Working is blue everywhere**: the Working, Starting and Waiting words and the working count in the Bots header now use the same blue as their spinner, instead of the theme's accent (green in some themes, where it read as a finished result). On light themes the text uses a darker blue so it stays readable.

## [0.28.1] - 2026-12-19

- **Deleted-bot cleanup and Paseo 0.22.0's archive checks**: when Paseo keeps a workspace open because archiving it would lose work (uncommitted files, a running agent, another plugin's warning), cleanup no longer reports "Workspace was not archived." as a failure. The workspace is left open, never forced, and the deletion warning says why.
- Chat rows for a workspace that belongs to no project show a folder icon.
- Built against Paseo plugin SDK 0.22.0. Still runs on Paseo 0.21.1 or later.

## [0.28.0] - 2026-12-19

- **Private answers in Slack**: `private` or `dm` in a message, or a channel listed under Private channels, sends the bot's answer to the asker as a direct message.
- **Read Paseo from Slack**: a bot can list your projects, its workspaces and what needs you. Public answers leave out paths, branches and titles.
- **Workspaces from Slack**: a bot can ask for a workspace in any project, on a new branch or in the project's folder, with a first prompt. Only the owner's messages can ask, and nothing is created until the owner presses Approve in a Slack direct message or in Changes to review. The agent runs in the bot's worker mode.
- **Permission requests by button**: a bot can send the owner its waiting permission requests as Allow and Deny buttons in a direct message.
- Update the Slack app from the new manifest once (adds `im:write` and turns on buttons), then press **I updated it** in Connectors. Before downgrading, press **Prepare to downgrade**.

## [0.27.0] - 2026-12-18

- **Bots** is now a crew of cards: each bot's face and state, purpose, counts for what needs you, is in progress and is scheduled, and a Chat button. Bots that need you come first.
- **A bot's page** opens with a header: status pill, purpose, model and folder, Chat and Pause, and four counts (Needs you, In progress, Waiting, Next run) that open the matching tab.
- **One row of tabs** with icons: Work, Chats, Automations, **Knowledge** (instructions and memory, Skills, Tools, tidy memory) and Settings. Connectors moved into Settings → Access. Older links still open the right place.
- **Knowledge and Settings** show a section list beside the chosen section on wide windows; phones keep a searchable list. Moving around never drops an unsaved draft.
- **Work** shows needs-you first as highlighted cards, then In progress, Waiting and Planned as columns (stacked on a phone). Suggestions, automations, chats and runs are cards; runs show a progress bar.
- **Inbox** has a heading with the number of waiting decisions, cards for questions and proposed changes, and an all-caught-up state. Loading shows placeholder blocks instead of a spinner.

## [0.26.0] - 2026-12-17

- **Tools**: give a bot MCP servers, by URL or by a command on this computer, or copy one from Claude Code, Claude Desktop or Cursor with one click (copied servers start switched off). Chats you start and their workers get them; automation and webhook runs, delegated chats, chats from Slack, GitHub or Jira and Look around never do. Keys stay in the bot's private folder and are never shown.
- Workers can be started only from chats you started, not from automation or webhook runs or delegated chats.
- **Questions in chat**: when a bot asks you something, the question shows in its chat as a card with its options. Answer there; the card turns to Answered wherever you answered.
- **Pin and rename chats** from a chat row's menu. Pinned chats stay at the top of the Bots list.
- **Settings** are grouped (Knowledge, Work, Access, Bot) with a search box; searching never closes an open section or drops unsaved text.

## [0.25.0] - 2026-12-17

- **Always allow** in Needs you remembers a shell command for that bot: exactly that command, with the same tool options, in the folder shown on the card, runs again without asking. Commands that look like they carry a secret are not remembered. Only chats you started use them; automation and webhook runs, workers, delegated chats and chats from Slack, GitHub or Jira always ask. Settings → Remembered commands lists them, with how often each was used, and removes them.
- Automations can run **every N minutes** (5 to 1440), counted from the last run.
- An automation can have a **webhook**: a private address on this computer (port 47821) that starts a run when something POSTs to it, with the body passed to the bot as data. Paused automations stay paused, and Home Chat automations cannot have one. Copy, replace or remove it in the automation editor.
- Memory: chats see the top 200 lines (or 24,000 characters) of MEMORY.md with a note when the rest is cut; bots keep longer detail in topic files; each finished owner-chat turn adds a line to a daily log the bot can search.

## [0.24.0] - 2026-12-17

- When a worker's first turn ends, its outcome, branch and item are posted to the bot's Home Chat, so the bot can pick the work up without you nudging it. Turn this off per bot with **Tell the bot when a worker ends**.
- New **Worker mode** per bot. **Fast**, the default for new and existing bots, starts Claude workers in auto mode, Codex workers in auto-review and OpenCode workers with auto-accept. Claude and Codex still check risky actions; OpenCode auto-accept has no safety check. **Same as chat** keeps the previous behaviour. Each bot's Home Chat is told once which mode applies.
- New **Follow up**, off by default: at the hours you pick, the bot gets its Waiting, Planned and stale items in Home Chat. After 3 follow-ups with no progress an item moves to Needs you. Passes are skipped while Home Chat waits on your approval; recent results show in Settings.
- A background automation can name the item it works on; its report in Home Chat names the item.
- Settings has a new **Workers & follow-up** section.

## [0.23.0] - 2026-12-14

- A bot chat's status spinner moves from the title line to the lower-right corner of the bot's picture, cut out of the picture in a small disc, as Morphise shows a workspace's status on its source icon. The title line starts with the title.
- Every status spinner is Morphise's size: 8 px, or 7 px on a picture under 24 px. Bot pictures in the Botwise sidebar block, on the Bots screen and on the bot page carry the same corner spinner.

## [0.22.0] - 2026-12-13

- Status marks are now Morphise's mini spinners: a faint ring with one bright quarter turning, no centre dot. Starting, Working and Waiting are blue and turn fast (0.9 s); Needs input, Failed and Unread turn slowly (2.4 s). Failed now turns too, and Waiting is no longer a still dashed ring.
- Idle / Done shows no mark, as a settled chat does in Morphise; the status word still shows beside it. A settled bot's avatar has no badge, and an automation whose last run succeeded shows its calendar icon.
- Status text keeps the theme's colours; only the spinner uses Morphise's blue, which is too light for text on light themes.

## [0.21.0] - 2026-12-12

- A bot chat that has finished its turn but is still waiting on background work or agents it started now shows Waiting, in the Working colour, and counts as working in the Bots heading instead of waiting for you.
- An item set to Waiting (on CI, a deploy or a teammate) is drawn as busy, no longer in the amber "needs you" colour; only Needs you items ask for your attention.
- Bot chats get only the Botwise tools their provider can use: tools blocked by Paseo's tool policy are left out, and the bot's instructions no longer describe tools it does not have. Providers that ignore added instructions get none.
- Botwise's Sidebar settings show which Botwise tools a provider's tool policy blocks: "Blocked by tool policy for <provider>: <tools>".
- A notification Paseo holds back because you were already looking is no longer logged as sent.
- Botwise text follows the interface, content and code sizes in Settings > Appearance.
- Bot chat rows show the project's own icon next to the workspace name.

## [0.20.0] - 2026-12-12

- Hook tests carry the session capabilities Paseo 0.21.1 adds to `agent.open.before`.
- Requires Paseo 0.21.1 or later on the daemon and app, and builds against `@getpaseo/plugin` 0.21.1. Paseo 0.20 daemons and apps no longer load this version; update Paseo first.

## [0.19.3] - 2026-12-10

- The bot footer is drawn in the same box as the other review cards at the end of a chat: thin border, a monochrome bot icon, the bot's name and what it needs now (still in its status colour), and a chevron at the right end; pressing it opens the bot.

## [0.19.2] - 2026-12-10

- The bot footer waits until the chat's turn finishes, so nothing sits inside a live reply.

## [0.19.1] - 2026-12-10

- The bot footer is one step-style line (name and status) instead of a bordered two-line block.
- Chat footer lines now share one layout with Paseo's own step rows: space above, so they never run into the row before them, the same left inset, an icon, muted text and no card.

## [0.19.0] - 2026-12-10
- Build against the Paseo 0.20.3 SDK while still loading on Paseo 0.20.2. Features new in 0.20.3 are used only when the app has them.
- Let look-arounds and read-only workflow steps use Paseo's `inspect_workspace` tool and its other read-only host, workspace-script and provider tools. Drop `list_projects`, which is not a Paseo tool.
- Match tools by the server and tool name Paseo 0.20.3 sends with each permission request, and fall back to the provider's tool name on older daemons. Approvals, bookkeeping and memory cards use the same matching.
- Report a background run as failed, not refused, when Paseo does not accept its deny, and log failed denies, allows and archives instead of dropping them.
- Draw the working status in the theme's accent colour instead of a fixed blue.
- Keep all browser access in one web-only module; behaviour is unchanged.
- Open the waiting chat, not the bot screen, from a background bot chat's notification.
- Add a footer at the end of a bot's chat with the bot's name, what it needs now and a button that opens the bot (Paseo 0.20.3 or later).

## 0.18.0

- Add a visible recovery overview for unknown and failed-but-termination-unconfirmed attempts, with exact identities, recorded evidence and safe next-step guidance.
- Offer explicit cancellation reconciliation after a previous cancellation request through the existing revision-bound confirmation. Inspection does not archive, acknowledge or retry work.

## 0.17.3

- Require Paseo 0.20.2 or later on the daemon and app, and pin the development SDK to 0.20.2. Workflow state, connector behavior and permissions are unchanged.

## 0.17.2

- Allow cancellation to reconcile unknown or termination-unconfirmed workflow attempts through the existing exact-agent ownership checks. Acknowledgement still never authorizes replay.
- Return the plugin's asynchronous cleanup work and stop delayed reconnection during teardown.
- Give tracked workflow work a 1-second settlement window before durable recovery. Late native dispatch remains explicitly uncertain instead of returning to a running state after shutdown.
- Prevent connector startup from reopening sockets or polling after cleanup, including when credential loading or inbox recovery was still pending.

## 0.17.1

- Align shared buttons with Paseo's pill shape, pointer/touch geometry, label weight and hover/pressed/disabled states.
- Use neutral segmented navigation and selection controls, visible keyboard focus, quieter typography and a shared content rail.
- Use public host TextInput and ScrollView wrappers without changing form state or action handlers.
- Remove the duplicate Botwise heading and retain all workflow, approval, recovery and draft behavior.

## 0.17.0

- Add a task-focused Inbox, Runs, Workflows and Bots interface. Separate bot Work, Automations and Configuration while retaining existing routes and actions.
- Add guided workflow definitions with immutable run snapshots, serial/parallel dependencies, mapped list steps, owner decisions, ordered fallback bots, bounded whole-step rework and scheduled starts.
- Add explicit script authorization, literal executable/argument dispatch, bounded input/output, timeout and owned process-group cleanup on macOS/Linux.
- Persist admission reservations, exact native task identities, unknown execution and scheduled preparation failures. Never automatically replay uncertain work.
- Bind starts and confirmations to reviewed revisions; keep unresolved start identity on the device across reloads.
- Preserve existing automation dependency semantics. Quotas are admission estimates, not billing caps; native interactive reopen fails closed rather than using unverified changed settings.

## 0.16.6

- Anchor bot-chat actions to the selected row, matching Quick Chats placement, with viewport-aware positioning, outside dismissal and keyboard navigation.
- Drive bot-chat indicators, status text and counts from one shared native agent observation instead of 15-second agent scans and lifecycle-hook timing.
- Preserve live updates through initial pagination and reconnects, and release observation when the last sidebar subscriber leaves.
- Correct the overview's sidebar placement description to match the existing Morphise-only desktop/web chat section.

## 0.16.5

- Use Paseo's standard Botwise navigation row only in the normal sidebar. Preserve Morphise's existing attention block and Morphise-only chat section unchanged.

## 0.16.4

- Restore the pre-phone-change Bot chats presentation from 0.16.0 and show it only inside Morphise's desktop/web sidebar view. Hide the section in normal Paseo, other sidebar views, and native clients; retain backend features and stored configuration.

## 0.16.3

- Match expanded bot chats to the workspace-list pattern: one status marker, regular-weight title, one bot/location metadata line, and an independent vertical action menu. Remove avatar tiles, duplicate status marks, third preview lines, and colored row cards; preserve details in tooltips, accessible labels, and menus.

## 0.16.2

- Use Paseo's standard sidebar row for Bots, matching neighboring icons, typography, spacing, and interface-size settings. Move disclosure to the trailing controls and keep the status summary compact.

## 0.16.1

- Keep a host-rendered Bot icon visible in the Bots sidebar heading on phone and desktop, including when the chat list is collapsed, without requiring Morphise.

## 0.16.0

- Add owner-only automation subfolders with canonical containment checks at save and dispatch, no root fallback and explicit known pre-launch failures.
- Use separate folder/week workspace mappings with actual-directory and ownership checks, preserving legacy Monday maps and proposal boundaries.

## 0.15.0

- Add owner-configured Run after dependencies: scheduler starts a dependent after all newer scheduled prerequisite runs end, with serialized readiness revalidation and at-most-once slot admission.
- Validate same-bot graphs and protect referenced prerequisites on both deletion paths and Home-mode changes. Show named dependencies instead of a next clock time.

## 0.14.0

- Add configurable hourly, daily, weekdays, multi-day weekly, monthly, yearly and custom cron controls with validation, summaries and draft preservation, without new persisted schedule types.
- Hide newly created weekly workspaces while keeping report agents foreground and reachable through Bots.
- Display initializing and running chats identically as Working. Extend next-run preview for leap-day schedules and reject malformed cron fields.

## 0.13.1

- Show all six chat states with Morphise-compatible default colors, geometry and motion, retaining unread attention through the sidebar feed.
- Keep sidebar text, indicators and counts consistent; preserve unread chats in attention-first sorting and remove the misleading static provider mark below avatars.

## 0.13.0

- Add This week's workspace automation mode: visible automation-named tabs share a bot workspace dated by Monday in the schedule timezone, without Home Chat delivery.
- Serialize workspace selection per bot, validate saved ownership, retain twelve week mappings and document downgrade conversion for automation proposals as well as schedules.

## 0.12.0

- Validate complete item snapshots before saving; keep permission cards restricted to exact tool identities and complete supported inputs.
- Save connector acceptance and handoff intent durably; retain interrupted outcomes as unknown without replay and expose tracking acknowledgement.
- Reserve automation capacity before launch, preserve unresolved history, add overlap controls and a run inspector with honest completion labels.
- Save worker identity before creation, preserve closed-item state across late replies and distinguish tracking acknowledgement from stopping work.
- Record optional deliverable evidence, remove only exact duplicate memory facts locally, and include compact descriptions in Skill discovery.
- Expand deterministic regression coverage for interruption, ownership, concurrent admission, stale acknowledgement and evidence preservation.

## 0.11.2

- Queue awaited Home Chat follow-ups through the daemon instead of observing idle state before sending. Successful completion means daemon acceptance, not a finished bot turn.
- Keep connector scheduling and item-answer delivery contracts unchanged.
- Require Paseo 0.19.1 or later and align the development SDK.

## 0.11.1 - 2026-12-04

- Fix bot chats missing from the sidebar. Paseo reports every agent that is not loaded in memory as closed, so Botwise was hiding most real chats. Only archived chats are left out now.
- Keep the Bots header, New bot and Open Botwise shortcuts when there are no chats to list. In 0.11.0 the whole section disappeared.

## 0.11.0 - 2026-12-04

- Remove the Last active time filter from bot chats. The sidebar now lists every open chat, however old; only the sort order (Needs attention first or Most recent first) remains. The "No chats active in this time window" message is gone: with no open chats, the section is hidden. A previously saved activity choice is ignored. The per-subscriber aging timer is removed.

## 0.10.10 - 2026-12-03

- Bot chats always show five measured rows before scrolling. Remove the Chat viewport rows setting; the stored value is kept for older clients but no longer read. Sort and activity filters are unchanged. Increase the responsive cap from 40% to 50% of window height so five rows fit where space allows. All available chats remain scrollable immediately.

## 0.10.9 - 2026-12-03

- Remove Show more and Show less from bot chats. All available eligible chats now scroll immediately inside the bounded list.
- Rename the existing count preference to Chat viewport rows: it controls list height (default 3 rows, capped to fit the window), not which chats are rendered. Existing saved choices are retained.

## 0.10.8 - 2026-12-03

- Remove the Bots heading's hover/focus tooltip while retaining its accessible label and fold action. New bot and Open Botwise shortcut tooltips remain.

## 0.10.7 - 2026-12-03

- Hide the Bots header count badge when its count is zero. Positive counts, header shortcuts and sidebar placement are unchanged.

## 0.10.6 - 2026-12-03

- Place the live Bots section in Morphise's optional ordered bottom slot on web/desktop when present. Otherwise retain the existing default/plugin-sidebar/rail placement. Slot removal and sidebar replacement recover the normal destination; no cloned component or additional subscription.

## 0.10.5 - 2026-12-03

- State indicators retain their theme colors and normal indicator opacity when an inactive chat is muted. Monochrome and configurable opacity now apply to row content, not the indicator or its ancestors, on web and native.
- Existing hover/focus restoration, status animation, header alignment and fixed-height scrolling remain unchanged.

## 0.10.4 - 2026-12-03

- Muted inactive chats default to 75% opacity instead of 50%, with a device-specific opacity setting from 25–100% in 5% steps. At 100%, rows remain monochrome without fading. Hover, keyboard focus and attention states still restore full opacity and color.
- Includes the simplified “Show more · N” footer and removal of the redundant “All chats in Botwise” link from 0.10.3.

## 0.10.3 - 2026-12-03

- Remove the redundant “All chats in Botwise” footer. The header shortcut still opens Botwise.
- Show “Show more · N” only when additional eligible chats are available. Show less and fixed-height scrolling are unchanged.

## 0.10.2 - 2026-12-03

- Align the Bots header's New bot and Open Botwise shortcuts with Morphise's Quick Chats header: matching button dimensions and header heights for desktop and compact layouts, with non-shrinking action slots. No per-icon offsets or changes to chat actions.
- Browser regression measures both shortcut columns and vertical centers, including a narrow sidebar and compact remount.

## 0.10.1 - 2026-12-03

- Optional device-specific **Mute inactive chats** under Sidebar settings. Settled chat rows become monochrome at half opacity, matching Morphise's inactive workspace treatment on web.
- Working, starting, approval, error and unread chats remain prominent. Hover, keyboard focus or the focused chat's composer restores full opacity and color. This changes appearance only, not notifications, sorting, filtering or chat actions.
- Off by default. Existing settings retain their saved count, sort and activity choices. Native avatar and provider marks use neutralized colors without browser filters. The optional dimmed appearance reduces contrast; switch it off for the normal appearance.

## 0.10.0 - 2026-12-03

- Deleting a bot archives its bound chats before moving its saved files to trash, with a second cleanup pass afterward. Running chats are interrupted; their history is kept.
- Only bot-only plain-folder workspaces are archived. Mixed-owner workspaces, workspaces with terminals, git checkouts and worktrees stay open. Parent chats with unrelated descendants are not archived automatically.
- First-pass cleanup failures leave the bot folder in place and report partial progress. Failures after the move return a warning without leaving the app on a deleted bot page.
- Startup cleanup handles chats of previously deleted bots using positive evidence from trash directories, excluding ids that still exist. Cleanup scans all pages, including archived and background chats, and serializes with deletion.

## 0.9.0 - 2026-12-03

- Device-specific sidebar chat count (1–10, default 3), recency or attention-first sorting, and last-active windows of 24 hours, 48 hours, 7 days, 30 days or all time. Filtering and sorting happen before the sidebar limit, independently for each connected device.
- Show more keeps the collapsed list's height and scrolls vertically instead of expanding into the workspace list. The list height adapts to the window. Empty time windows link to all chats.
- Background automations start fresh hidden agents with independent runtime settings and post their final report once to Home Chat. Delivery is claimed atomically, interrupted/ambiguous sends remain uncertain, and failed delivery keeps the agent for inspection. Accepted delivery archives the run agent without confusing archive errors with send failures.
- New Home Chats are hidden from workspace lists and remain accessible through Botwise. Existing Home Chats, saved automation modes and schedules stay unchanged. Wait for active runs and deliveries to finish before updating. Downgrade requires reviewing background-mode values in both automations and stored automation proposals.

## 0.8.3 - 2026-12-03

- Consistent Morphise-style dot-and-ring status indicators across bot chats, avatar badges, conversation labels, work items, automation results, delegated tasks and reviewed changes.
- Starting/working rotate quickly; needs-input/unread rotate slowly; failed and idle/done stay still. State labels remain visible, and colors are consistent across surfaces.
- Motion respects reduced-motion preferences and pauses when the app is inactive. Animation loops stop on state changes and unmount; indicators remain static until motion preference is known.
- Bot status aggregation now handles initializing chats, status-only errors and archived chats consistently with individual chat indicators. Custom Morphise indicator preferences are not synchronized; Botwise uses the reference defaults without requiring Morphise.

## 0.8.2 - 2026-12-03

- Successful bot deletion returns to the Botwise home page before waiting for cached queries to refresh. A failed deletion stays on the bot page and shows the error.

## 0.8.1 - 2026-12-02

- Cleaner bot settings: compact model summary, host selectors instead of model-chip walls, and labelled expandable sections with current-state summaries. Advanced settings stay available without dominating the page.
- Skills opens as a simple list. New/edit/import forms appear only when requested; unrelated toggles preserve drafts, and destructive actions wait until the draft is saved or canceled.
- Reviewed changes show readable field previews alongside the complete before/proposed record. Approval still requires opening the preview.
- Settings disclosures preserve mounted editor state, and unrelated settings saves no longer remount the bot identity editor.
- Full-form saves reject stale settings instead of overwriting another client's changes. Canceled import previews cannot replace newer Skill drafts, and editing locks the selected Skill's availability until Save or Cancel.

## 0.8.0 - 2026-12-02

- Optional bot-specific memory: switching off preserves notes/history, blocks bot memory writes and cleanup, and omits notes on new session opens. Memorise availability is advisory; no automatic memory copying or backend switching.
- Model profiles include thinking levels, supported provider controls and specialist delegation notes. New chats, templates, workers and delegated tasks retain saved settings; restricted connector/background paths keep their own modes.
- Private Skills tab: create/edit, enable/disable, restore previous text and move to trash. Explicit discovery/read tools work with custom bot working folders. Import previews accept local or GitHub SKILL.md text only, never scripts/assets; skills.sh entries require their GitHub source link.
- Reviewed chat management for bot profiles/instructions, new bots, Skills and automation create/edit/pause/resume/run/delete. Owner approval shows before/proposed content; applying claims persist before mutations, and interrupted actions are not replayed.
- Same-host named-bot delegation with target identity, cycle/depth checks, saved task results and one result-delivery attempt. Interrupted tasks or sends are marked uncertain, not relaunched or resent.
- Automation timezones and independent new-run model/permission settings. New-agent outcomes follow the first correlated task turn; Home runs report delivery only. Legacy status vocabulary stays readable, with richer optional outcome metadata.
- Persistent unread completion/failure indicators, acknowledged by exact result and chat identity.
- Cleanup uses revision checks and run invalidation to discard stale edits, including memory off/on cycles. Retention-test setup no longer performs hundreds of unrelated disk writes.
- Verification: type checks and automated tests; isolated Paseo 0.18.2 plugin load, configuration/Skill/timezone RPC round trips and web screen inspection. No physical mobile, live connector, or model-driven delegation acceptance was performed for this release.

## 0.7.2 - 2026-12-02

- Describe Botwise directly in product copy, templates and documentation. Source attribution and license notices remain in credits and source headers.
- Workspace templates use Paseo terminology and ask for the host's workspace tools instead of a different application's command.

## 0.7.1 - 2026-12-02

- Bot chats stay attached above the workspace list when the sidebar view is replaced repeatedly, with or without Morphise. Placement no longer permanently stops after a burst of changes or competes with other sections for the first position.
- Older desktop sidebars with navigation inside a chrome wrapper find the workspace column correctly. The empty navigation anchor has no layout box on web; React cleanup restores the moved section before unmount.
- Browser regression coverage mounts the actual React section and checks subscription updates, keyboard folding and opening, default/plugin/rail placement, 24 destination replacements, and unmount/remount.

## 0.7.0 - 2026-12-02

- Removed "Advanced: Paseo Hub triggers" from the Connectors tab, together with Botwise's Hub trigger file generator (`botwise.hub.trigger`). Botwise's own Slack, GitHub and Jira connectors cover what it was for. Agents created with `PASEO_BOT=<botId>` (a script, or a trigger you write yourself) still bind to the bot with read-only memory.

## 0.6.0 - 2026-12-02

A pass over every Botwise screen for UI and UX issues.

- **Tooltips on every control:** buttons, chips, tabs, item and chat rows, automations, answer options, status menu, links, connectors, templates, the picture and colour pickers, and Show more rows. Disabled buttons say why on hover. The only exceptions are three settings dropdowns drawn by Paseo itself.
- **Resume works:** the Resume button on a paused bot turns it back on instead of opening Settings.
- **Links open:** URL links on items now open in the browser; the Slack setup has a "Create the Slack app" button instead of a plain URL.
- **Clearer pickers:** the bot's picture has a pencil badge; colours have names (Sky, Peach, Mint…) instead of hex codes.
- **Fixed icon sizes everywhere:** icons beside long text no longer shrink, and long names are cut with "…" instead of pushing buttons off the row.
- **Consistent hover, pressed and disabled looks** on every row and link, and larger touch targets on phones.
- **Errors you can see:** a failed settings save also shows a toast; "Couldn't load agents" shows on the new-bot form; the Who can ask entry is kept if adding fails, and Add and Remove can't be pressed twice.
- **Accessibility:** no buttons inside buttons (automation rows), real tabs for the memory views, a proper status menu, and labels on every Show more row.
- **Wording:** "From outside" instead of "From Hub", Jira instead of Linear, "New chat" for untitled chats, "archived" everywhere, the real template count, and no Linear option in Hub triggers.

## 0.5.3 - 2026-12-02

- The folder, branch and status icons on Bots rows keep the same size when the text beside them is long; before, a long workspace name squeezed its folder icon smaller.

## 0.5.2 - 2026-12-02

- Bots rows show the provider as its mark (Claude, Codex, OpenCode, Copilot) under the bot's picture, as Paseo's chat rows do, instead of writing "Claude Code" in the text. Hover the mark for the provider and model.

## 0.5.1 - 2026-12-02

- Hovering a chat row in the Bots section opens its details card beside the sidebar, after a short pause, instead of over the rows and toolbar below it. The card no longer repeats a workspace named like its project, drops the "click to open" line, and keeps the message quote short.
- The hidden "…" button no longer shows a "More actions" tooltip over an empty corner, and it stays visible while the pointer is on it.

## 0.5.0 - 2026-12-02

- **A menu on every chat row** in the sidebar's Bots section: hover a row and select **…**, or right-click it (long-press on touch). It offers Open chat, Open the bot's page, All of the bot's chats, Bot settings, Copy chat ID and Archive chat, each with a tooltip saying what it does.
- **Shortcut to the bot's page:** select the bot's picture on any row.
- Archiving from the menu works only on bot chats; the chat stays in History.

## 0.4.0 - 2026-12-02

- **Richer chat rows in the sidebar's Bots section**, like Paseo's and Morphise's chat rows:
  - First line: a status icon when it matters, the chat's name and its age.
  - Second line: the bot and its state, then the bot's latest message.
  - Third line: the branch (or workspace), the lines changed (+/−), "From outside" for Slack, GitHub, Jira or Hub chats, and how many requests wait when more than one.
  - Chats waiting for you get a warning-coloured edge and tint.
- **Tooltips on everything:** each row shows the chat's full name, state, provider and model, project and branch, changes and latest message; the heading, New bot, Open Botwise, Show more and the Botwise entry's buttons all say what they do.
- The heading shows the open count and "waiting" and "working" badges, with New bot and Open Botwise buttons.

## 0.3.1 - 2026-12-02

- The sidebar section of open bot chats is now called **Bots**, and the entry listing bots that need you is labelled **Botwise**.
- Clearer rows: a larger bot picture with a working or waiting dot, the chat's own name (no repeated bot name, so "Pull request review · Home Chat" reads "Home Chat"), and only states worth reading ("Needs your approval", "Working", "Stopped with an error"; idle chats just show the bot).
- Chats waiting for you stand out in bold, and the heading shows a "waiting" badge next to the open count.
- An arrow in the heading opens Botwise, and a link appears when there are more chats than the sidebar lists.

## 0.3.0 - 2026-12-02

- **Bot chats in the sidebar.** A new section right above your workspaces lists open bot chats like Morphise's Reminders: the bot's picture, the chat, the bot and its state, and its age; the heading shows how many are open and how many need you. Chats that need you always come first, however old; five show, then Show more (up to 30). Select one to open it.
- Works in Paseo's own sidebar, in Morphise's sidebar, and with Morphise's app rail.
- Chats started from Slack, GitHub, Jira or Hub are labelled "From outside".
- In Morphise's app rail, the Bots entry shows as a bot icon.

## 0.2.0 - 2026-12-01

- **Slack, GitHub and Jira, built in.** Botwise connects to them itself, from your computer, with no Paseo Hub and no public URL. Connect each once in a bot's Connectors tab, then turn it on per bot with a handle and where it listens.
  - Slack: Socket Mode app from a manifest Botwise gives you; mention it or DM it; replies in the thread reach the same chat.
  - GitHub: your GitHub CLI login or a token; comment `/<handle>` in a listed repository.
  - Jira Cloud: site, email and API token; comment `/<handle>` in a listed project.
- Each thread or issue gets one chat, and the bot answers there with the new `bot_reply` tool. It can post only to the place that chat came from, and each reply waits for your approval (at most 10 per thread per hour).
- Only you and people in Who can ask can reach a bot; entries now name their service (`slack:U0123`, `github:login`, `jira:<account ID>`). Other people's messages never reach the bot. New chats are limited to 10 per sender and 30 per connector each hour.
- Chats from outside run in Claude Code's Always Ask mode, so every command or file change waits for your approval. Codex bots cannot take them (Codex in Paseo has no mode that asks first).
- The Connectors tab shows each connection's status and recent messages; Hub triggers move under Advanced.
- The sidebar's Bots entry is labelled just "Botwise".
- Slack and Jira were tested with unit tests only; GitHub was tested live.

## 0.1.0 - 2026-12-01

- Bots have new pictures: 20 robot faces drawn for Botwise (Spark, Bolt, Pip, Echo and more) on the bot's color, replacing the previous mascots. Existing bots keep a picture in the same place in the list; templates each have their own face.

## 0.0.0 - 2026-12-01

Botwise now tracks work as items and supports background routines.

- **Items.** Each bot tracks its work as numbered items: Needs you, In progress, Waiting (with what it waits on), Planned, Done and Canceled. The bot adds and moves them with new tools (`bot_item_add`, `bot_item_set`, `bot_item_comment`, `bot_item_done`, `bot_item_cancel`, `bot_item_list`, `bot_item_show`).
- **Questions with suggested replies.** A bot asks on an item with options and one marked **Recommended**; your answer goes to its chat and moves the item to In progress.
- **Bot Home** with Needs you, In progress, Waiting, Planned, Closed, Suggestions, Automations and Up next, plus **Chats**, **Connectors** and **Settings** tabs.
- **Automations** per bot: hourly, daily, weekdays, weekly or cron, in the Home Chat or a new chat each run, with Pause, Turn on and Run now. Bots can create them when you ask in chat; ones you did not ask for start paused.
- **Look around** (Suggestions with Start and Dismiss, Look now) and **Tidy memory** overnight, both read-only and limited to Claude Code bots (Codex in Paseo has no selectable read-only mode).
- **Memory history** with Undo for every change, plus What it knows with Add memory and Forget.
- **Workers**: `bot_worker_start` hands code work to a new agent in its own worktree, linked to the item.
- **New bot**: picture (20 mascots, 11 colors), name, identity, where it runs. The working folder is optional; a bot without one gets its own folder.
- **24 templates** with categories, search and details; each brings its skills and its schedules turned off.
- **Settings**: notifications (Needs you, Task complete, Couldn't finish), look around, tidy memory, stale items, soul and memory, who can ask, pause, delete.
- First-run rules: a new bot greets you, does one small piece, then writes its instructions with `bot_set_instructions`.
- The sidebar shows each bot's picture, and counts items that need you.
- A bot's own bookkeeping tools never wait for your approval.
- Bots made before 2.0 keep working; look around and tidy memory start off for them.

## Early release - 2026-11-30

- Redesigned screens. The Bots screen opens with "Needs you" across all bots, then your bots as a list. Each bot page has Activity, Instructions, Memory, Triggers and Settings tabs, and the chosen tab survives a reload.
- Answer approvals from Botwise: a card shows the command, URL, search or memory note and offers Allow and Deny (or the provider's own choices). Requests the card cannot show in full (file edits, plans, questions, long commands) open the chat instead; the server enforces the same rule.
- Pick a bot in any new chat: the composer has a "Bot" menu that binds the chat to the bot and applies its agent, model and permissions.
- Sidebar workspace rows name the bot working in them.
- Memory notes record which chat saved them. Every save of instructions or memory keeps the replaced text; the last 20 versions of each file can be loaded back from the "Earlier versions" list.
- New bots can start from a template: PR reviewer, Bug triager, CI fixer, Release notes writer. "Botwise: new bot" is in the Command Center.
- Background bot conversations notify you when they need approval or fail.
- Chats started from Hub are marked "From Hub" and listed under Triggers, which also states what Botwise enforces for them.
- Chats started from a bot page now get Paseo's own title instead of the bot's name.

## Early release - 2026-11-30

- The sidebar's Bots item no longer disappears when it has nothing to list. With no bots it shows "Bots / Create your first bot"; when nothing needs you it shows "Bots / Nothing needs you · N bots". Both open the Botwise screen.
- When the list shows, an arrow beside the "Bots" heading opens the Botwise screen.
- Works the same with and without Morphise; with Morphise's Tiles layout, the tiles stay as they are.

## Early release - 2026-11-30

- Choose what the sidebar's Bots list shows: only bots that need you (the default) or all bots. Set it in Settings > Plugins > Botwise > Sidebar, or with "Botwise: choose which bots the sidebar shows" in the Command Center. The choice is saved per device.
- With All bots, bots that need you come first, then the rest by name; each row says how many conversations the bot has. The heading count shows how many bots need you.

## Early release - 2026-11-30

- Fix the sidebar Bots list showing a conversation as waiting after it was answered, when the sidebar was opened again later. A newly opened sidebar now reads the current state from the daemon.
- Verified with and without Morphise: on plain Paseo the list sits at the end of the top navigation, above Workspaces.

## Early release - 2026-11-29

- The sidebar shows a "Bots" list only when a bot has a conversation that needs you: waiting for approval or stopped with an error. It replaces the always-visible Botwise sidebar button; open the Botwise screen from the Command Center.
- The list comes from the daemon, which sees pending approvals, and updates when a bot conversation starts, ends, asks for permission or gets an answer, with a 15-second check while the sidebar is open.
- With Morphise 0.81.1 or later, the list sits above Morphise's sidebar toolbar without changing its tile layout.

## Early release - 2026-11-29

- Fix installation from GitHub and the registry: server code no longer imports types from `@getpaseo/client`, which is not available when Paseo builds a managed checkout.

## Early release - 2026-11-29

- Bots: named agent roles with a purpose, agent, model, permission mode and working folder.
- Instructions (`SOUL.md`) and memory (`MEMORY.md`) as plain Markdown files, delivered to the agent when a chat starts, resumes or reloads.
- `bot_remember` tool for chats started in Paseo; chats started from outside Paseo get read-only memory.
- Bot page with a "Needs you" list of conversations waiting for approval or stopped with an error.
- Hub trigger template that binds Slack, GitHub, Linear, schedule and webhook runs to a bot with `PASEO_BOT`.
