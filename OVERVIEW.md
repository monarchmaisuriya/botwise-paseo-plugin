Botwise brings personal bots to Paseo. A bot has a name, a picture, a purpose, its own instructions (`SOUL.md`) and memory (`MEMORY.md`), and works on this computer with your own Claude Code or Codex. It keeps track of everything it does for you as numbered items, asks you when it needs a decision, runs automations on a schedule, looks around for next steps, and tidies its memory overnight.

## Repeatable workflows

Open Inbox for decisions, Runs for execution history, Workflows for reusable definitions, or Bots for your specialists. The guided workflow editor supports bot tasks, trusted scripts, owner decisions, parallel dependencies, list fan-out, scheduled starts, ordered fallback bots and bounded whole-step rework. Each run keeps a frozen definition and separate attempt history. Reports are not independent proof of completed deliverables.

Pause stops new admission, not existing execution. Cancellation requests termination and records uncertainty if it cannot confirm it. Unknown work is never automatically replayed. Fallback requires an explicit retry after confirmed failure. Acknowledgement does not prove termination or permit replay.

Uncertain runs show a recovery overview with exact attempt and agent identities, recorded notes and explicit limits on termination evidence. Open an exact agent to inspect it, or review a run-wide cancellation reconciliation when termination is still unconfirmed. Reconciliation uses the existing confirmation and never automatically retries work.

Quota controls reserve token/cost estimates and enforce admission counts, not actual provider billing caps. Non-worktree steps use Claude plan mode; other providers require a worktree. Neither is a sandbox. Native interactive resume/refresh/import are currently refused to protect frozen launch settings, so interrupted execution requires inspection rather than seamless continuation.

Trusted scripts require a macOS or Linux host, explicit authorization and an absolute executable with literal arguments. They run with your host user's access, receive bounded JSON input, and have timeout/output/process-group limits. They can access your files and network. Native task prompts, frozen bot instructions and reports are sent to the selected agent providers. Workflow records stay in private files under Botwise's local data root; local storage does not mean prompts stay on the machine.

## Create a bot

Open **Bots** in the sidebar and select **New bot**: give it a name and a picture (20 robot faces, 11 colors), optionally say who it is and what it does, and check where it runs (**Change** picks another agent, model, permissions or folder). Nothing is created until you select **Create**. Or select **Templates** and pick one of 24 jobs (Pull request review, CI failures, Daily standup notes, Release notes and more): it comes with its purpose, its skills, and its schedules turned off.

A new bot greets you in its Home Chat and asks what to work on first. It does one small piece right away, then writes down what it is for.

## Its Home

**Bots** shows your crew as cards: each bot's face and state, what it is for, how many things need you, are in progress and run on a schedule, and a Chat button. Bots that need you come first, paused ones last, and approvals you can answer sit above the cards.

Each bot's page opens with a header: its picture, name, a status pill, its purpose, model and folder, Chat and Pause, and four counts (Needs you, In progress, Waiting, Next run) that open the matching tab. One row of tabs follows: **Work**, **Chats**, **Automations**, **Knowledge** (instructions and memory, Skills, Tools, tidy memory) and **Settings** (Work, Access and Bot groups, including Connectors). On a wide window, Knowledge and Settings show a list of sections beside the one you pick, with search; on a phone they are a searchable list that opens in place. Work shows:

- **Needs you**: items waiting on your decision, and chats waiting for your approval. Open an item to see its question with suggested replies (the bot marks one **Recommended**), or answer in your own words. Your answer goes to the bot's chat and the item moves to In progress. When a bot asks you a question in its chat, the question shows there as a card with its options, so you can answer where it asked; the card shows "Answered" once anyone answers. Approvals whose command, URL or note is fully shown can be allowed or denied right there. For a shell command in a chat you started, **Always allow** also remembers it: the bot then runs exactly that command, with exactly the same tool options, in the folder shown on the card, again without asking. A longer command, other options or another folder still asks, and commands that look like they carry a secret are not remembered. Only chats you started use remembered commands: automation and webhook runs, workers, delegated chats and chats from Slack, GitHub or Jira always ask. See and remove them in Settings → Remembered commands.
- **In progress**, **Waiting** (with what it waits on) and **Planned** items as three columns on a wide window, stacked on a phone, then **Closed**, numbered per bot. An item shows what "done" means, its chat and workers, and an activity log.
- **Suggestions**, collapsed until requested, from looking around, each with **Start** and **Dismiss**, and **Look now**.

The **Automations** tab contains schedules, **Pause** / **Resume**, **Run now**, saved run details and a secondary **Up next** disclosure for looking around and memory upkeep. Existing unresolved uncertainty remains visibly linked from Work.

## Memory and reusable workflows

Bot-specific memory works without another plugin. Each chat sees the top of MEMORY.md, at most 200 lines or 24,000 characters, with a note when the rest is cut. Longer detail goes in topic files the bot reads when it needs them (`bot_memory_topic`). When memory is on, each finished turn of a chat you started adds one line (time, chat name and the start of the bot's reply) to a daily log in the bot's folder, which the bot searches with `bot_search_chats`; turning memory off stops new log lines. In Settings, turn it off to stop supplying saved notes on new session opens, reject bot memory writes and pause cleanup. Notes and history stay available for manual editing and Undo. Existing conversations can already contain notes; turning memory off does not erase chat history or prevent a same-user program with file access from reading files.

If Memorise is running on this host, Settings shows its availability. Memorise's shared/project memory and tools remain independent; availability does not mean it is enabled for this bot's working folder. Botwise never copies or synchronizes memories automatically. Keep the bot's role in Instructions, ongoing work in items, and shared project facts in shared memory when that tool is available and authorized.

The Skills tab manages private reusable workflows: create/edit, enable/disable, restore previous content, or move a Skill to trash. Enabled Skills are discovered through the bot's tools even with a custom working folder. Import previews accept a host folder or a GitHub link ending in SKILL.md; for skills.sh, open the entry's GitHub source first. Imports copy text only, not scripts or supporting assets, and do not execute it. Review the text before saving. Disabled Skills cannot be read through the agent's Skill tool.

## Tools from MCP servers

Settings → Tools gives a bot extra tools from MCP servers: add one by URL or by a command on this computer, or copy one you already use in Claude Code, Claude Desktop or Cursor with one click. Copying takes its settings, including any keys, into the bot's private folder (`mcp.json`, readable only by you), switched off until you turn it on. Settings shows header and environment names, never their values, and hides passwords, query values and secret-looking arguments in addresses and commands. Chats you start and the workers they start get the bot's enabled servers when they open; automation and webhook runs, delegated chats, chats from Slack, GitHub or Jira and Look around never do. Each tool call still follows the bot's permission mode.

## Specialist handoffs and reviewed changes

Ask a bot to delegate to another bot on this host, or start your request with @Bot Name. The bot uses its delegation tools to launch a separate native child chat with the target bot's instructions, enabled memory, Skills and saved runtime settings. Delegation notes in Settings explain each specialist's purpose. This is model-directed delegation, not a composer autocomplete or guaranteed mention parser. It does not replace isolated coding workers.

The first confirmed result returns to the originating chat. Chats lists delegated tasks and saved results. Self-delegation and cycles are rejected, and depth is limited to eight bots. Interrupted tracking or delivery is marked uncertain, never automatically relaunched or resent; inspect the existing task agent before starting replacement work.

Bot profile, instruction, Skill and automation changes requested through Botwise's management tools wait in Home under Changes to review. Expand the full proposed change before approving or reject it. New chat-created automations remain paused after approval until you turn them on. Interrupted applications are marked uncertain and not replayed automatically. Direct owner edits in Settings remain available.

## Runtime settings and scheduled results

Bot settings include the provider's thinking levels and supported extra controls. Saved settings apply to new chats and workers, not an existing chat's configuration. External connector chats and read-only background passes retain their restricted modes rather than inheriting permission-relaxing options.

Settings starts with the bot's profile (picture, name, identity, model), then its sections. Open **Model & behavior** for runtime controls, or expand a labelled settings section for notifications, background work, instructions/memory or access. Closing a section keeps unsaved edits. Skills starts with its workflow list; **New Skill**, **Import** and **Edit** open inline forms without removing the existing actions.

Automations save an IANA timezone and offer every N minutes (5 to 1440, counted from the last run), hourly intervals/minutes, daily time, weekdays, selected weekly days, monthly dates, yearly month/date and custom cron. Missing monthly dates and non-leap February29 dates are skipped. Hourly intervals follow clock hours anchored at midnight, not time elapsed since the last run. Switching frequency keeps your drafts. **Run after** starts once after every selected same-bot automation's scheduled run ends, success or not. Manual runs do not trigger the chain; unknown or paused prerequisites block it. The clock trigger is inactive while dependencies are selected. Home Chat automations cannot be prerequisites because they track delivery rather than task completion.

A saved automation can have a **Webhook**: a private address on this computer (`http://127.0.0.1:<port>/hooks/...`) that starts a run when something POSTs to it. The request body reaches the bot as data, at most 256 KB, 10 calls a minute per automation; a paused automation or bot starts nothing, and the usual overlap and run limits apply. Home Chat automations cannot have a webhook, because the body is outside text. The address is the password: **New address** replaces it and **Remove webhook** stops it. Nothing listens until the first webhook exists, only this computer can reach it, and the port is fixed at 47821: if another program holds it, webhooks are off until it is free, rather than moving to an address callers do not know.

An optional **Folder** starts a non-Home automation in an existing subfolder of the bot's working folder. Missing folders and paths escaping through traversal or symlinks are refused without falling back. Changing the folder gives the automation a new workspace; the old one keeps its tabs. Only the owner sets this value, not bot proposals. Folder selection is not a sandbox: provider permissions and complete job-folder rules must be configured and verified separately. Botwise does not write those rules.

Choose **Home Chat**, **Its own workspace**, or **In the background**. **Its own workspace** gives the automation one hidden workspace named `<bot> · <automation>`; every run opens there as a new tab, kept until you close it, and sends nothing to Home Chat. The **Bots** sidebar shows one row per such automation, titled with its name; it opens the newest run (or the one that needs you), and its menu lists the workspaces of older runs (the dated weekly workspaces from before 0.29.0, or an earlier folder). A run's first message is a short label such as `Weekly Build Update · Dec 28, 09:00`: the task itself goes into the chat's hidden instructions, so it does not fill the chat, and a later question in an old tab does not redo it. Home Chat automations still show the task, since they add a message to an existing chat. A webhook body stays visible, labelled as data. A background automation can name the item it works on; its Home Chat report then names that item. Non-Home runs can use their own runtime settings. Background runs are hidden agents that post their final report to Home Chat and archive after accepted delivery; each stays its own row in **Bots**. Other chats a bot starts (from Botwise, Slack or GitHub threads, delegated tasks) open as tabs in a hidden `<bot> · Chats` workspace, and each code worker in its own hidden worktree workspace, so Paseo's workspace sidebar stays for your own work. Failed/uncertain delivery is kept for inspection, never automatically retried. Tool injection must be enabled in Paseo.

New Home Chats are hidden from workspace lists and remain accessible with **Chat** or the bot's **Chats** tab. Existing Home Chats are reused without archiving them. Home Chat runs use that chat's existing configuration and record prompt delivery only, not independently verified task completion. Older run records are labelled as legacy launch records. After interrupted tracking, outcomes become unknown rather than falsely successful. Wait for active runs and deliveries to finish before updating Botwise. Unread completion/failure indicators clear when the matching chat is opened through Botwise.

## What runs without you asking

- **Look around**: by default every 4 hours from 8 AM to 8 PM on weekdays, a read-only run that lists next steps under Suggestions. Anything that would write, run or send is refused.
- **Follow up** (off by default): at the look-around hours you pick, Botwise posts the bot's Waiting, Planned and stale items to its Home Chat so the bot checks each one. An item with no progress (a status change, a link or anything you did; a bot comment alone does not count) after 3 follow-ups moves to Needs you. A pass is skipped while Home Chat waits on your approval, and the last five results show under Settings → Workers & follow-up.
- **Tidy memory**: after a day with new chats, after 3 AM, local cleanup removes exact duplicate fact lines without a model call. Distinct facts and their sources stay unchanged. Every memory change is listed in **Settings → Soul and memory → History** with **Undo**.

Look around uses your agent plan and needs a Claude Code bot in read-only plan mode. Tidy memory is local and provider-independent. Bots made before Botwise 2.0 start with both off; turn them on in Settings.

## Bots in the sidebar

State indicators are Morphise's mini spinners throughout Botwise: a faint ring with one bright quarter turning round it. Starting, working and waiting are a fixed blue and turn fast; needs-input, failed and unread use the theme's warning, danger and success colours and turn slowly; idle/done shows no mark. Spinners are Morphise's size, and a bot chat's status sits on the corner of its bot's picture, where Morphise puts a workspace's status on its source icon. They match Morphise without requiring it. Reduced motion stops rotation, and inactive apps pause it. Status text remains alongside indicators; custom Morphise speed/color preferences are separate.

A **Bots** section appears in Morphise's desktop/web sidebar view, in its ordered bottom slot when available. Its heading shows how many bot chats are open, with "waiting" and "working" badges, plus buttons for **New bot** and **Open Botwise**. State changes follow Paseo's live agent updates rather than waiting for a polling interval. Each chat row has three lines, like a chat row in Paseo or Morphise:

1. The bot's picture (with a dot while it works or waits) and, under it, the provider's mark (Claude, Codex and others; hover it for the model); then a status icon when it matters, the chat's name and how long ago it changed.
2. The bot and its state ("Needs your approval", "Working", "Stopped with an error"), then the bot's latest message.
3. The branch or workspace, lines changed, "From outside" for chats from Slack, GitHub or Jira, and the number of waiting requests when there is more than one.

Chats waiting for you come first by default. In **Botwise plugin settings → Sidebar**, choose **Needs attention first** or **Most recent first**. The choice is saved on this device. Every chat that is not archived is listed, however old. With no chats, the header stays, with its New bot and open shortcuts.

All available eligible chats scroll immediately inside the fixed-height area, with no Show more or Show less step. The viewport shows five rows and adapts to the window height without pushing workspaces down. The sidebar normally lists up to 30 eligible chats; attention-first mode retains additional chats needing you. Select the bot's picture to open its page, or select a row to open its chat. Hover a row and select **…** (or right-click it, or long-press on a phone) for Open chat, Pin or Unpin, Rename, Open the bot, All of its chats, Bot settings, Copy chat ID and Archive chat. Pinned chats (up to 10) stay at the top and are never cut from the list; a name you give a chat is Botwise's own and an empty name restores the original. Tooltips show the provider, model and project. You can move or hide the section in Paseo's sidebar settings.

The chat section is hidden in Paseo's normal sidebar, other plugin sidebar views, and native clients. The separate **Botwise** navigation entry remains available outside Morphise; Morphise retains its bot-attention block.

**Mute inactive chats** in Botwise's Sidebar settings makes settled chat content monochrome at your chosen **Muted chat opacity**: 25–100% in 5% steps, default 75%. State indicators always keep their colours and normal indicator opacity. At 100%, the remaining content stays monochrome without fading. Working, starting, approval, error and unread chats stay bright. Hover or keyboard focus restores color and opacity, as does the currently focused chat. Muting is off by default and both choices are saved per device. Appearance only: no notifications are muted and no chats are hidden. Fading reduces contrast; turn muting off to keep the normal appearance.

## Code work and safety

For code changes the bot starts a worker, only from a chat you started: a new agent in its own git worktree on a new branch, linked to the item, so changes stay out of your checkout. **Worker mode** (Settings → Workers & follow-up) sets how workers ask: **Fast**, the default for new and existing bots, starts Claude workers in auto mode, Codex workers in auto-review and OpenCode workers with auto-accept, so they do not stop for routine approvals; Claude and Codex still check risky actions, OpenCode auto-accept has no safety check. **Same as chat** uses the bot's own chat settings. Each bot's Home Chat is told once which mode its workers use. When a worker's first turn ends, Botwise posts its outcome, branch and item to the bot's Home Chat so the bot can pick the work up; turn this off with **Tell the bot when a worker ends**. Later turns of the same worker are not reported, and a lost message is never resent. Worker creation intent is saved first; uncertain attempts are not automatically restarted. Closing or cancelling an item does not stop linked workers. Items can carry reported evidence; a finished turn or closed item alone is not verified completion. Chats started from outside Paseo (Slack, GitHub, Jira, or Hub triggers) receive read-only Botwise memory when enabled, but no Botwise memory-write, delegation or management tools. Connector chats retain their owner-approval mode. Other plugins' tools have independent permission rules. A paused bot starts no new work; existing chats continue.

## Reach it from Slack, GitHub or Jira

Botwise connects to Slack, GitHub and Jira itself, from this computer; nothing else is needed. In the **Connectors** tab, connect each once (for all bots), then turn it on per bot with a handle and the places it listens:

- **Slack**: create a Slack app from the manifest Botwise gives you (Socket Mode, no public URL), then paste its bot token (`xoxb-`), app-level token (`xapp-`) and your member ID. Mention the app in a channel, starting with the bot's handle, or send it a direct message. Later replies in that thread reach the same chat.
- **GitHub**: uses your GitHub CLI login (or a classic token with `repo`). In the repositories you list, comment with a line starting `/<handle>`. Checked every minute.
- **Jira Cloud**: your site, Atlassian email and API token. In the projects you list, comment with a line starting `/<handle>`. Checked every minute.

Each thread or issue gets one chat; the bot answers there with `bot_reply`, signed with its name, after you approve the reply in Needs you. Conversational connector chats need a Claude Code bot: Codex in Paseo has no mode that asks before acting. Only you and the people in **Who can ask** (written `slack:U0123`, `github:login`, `jira:<account ID>`) can start or steer a chat; anyone else's message is listed under Recent messages and never reaches the bot. Replies cannot ping `@channel`, `@here` or GitHub users. Slack messages sent while Paseo is not running are missed; GitHub and Jira catch up on the last 24 hours. Tokens are kept in a file only you can read and are never shown again.

In Slack, a bot can also:

- **Answer privately.** Put `private` or `dm` in your message and the answer comes to you as a direct message. Channels listed under **Private channels** always get private answers. Privacy is fixed by the message that asked, so someone else in the thread cannot turn your private answer public.
- **Read Paseo.** Ask for your projects, the bot's workspaces or what needs you. Anyone in Who can ask can read these; in a public answer, paths, branches and titles are left out.
- **Ask for a workspace** in any project, on a new branch or in the project's folder, with a first prompt. Only your own messages can do this. Nothing is created until you press Approve, in a Slack direct message that shows the whole request or in Paseo's Changes to review; the first answer wins. The new workspace's agent runs in the bot's worker mode and gets no Botwise instructions, tools or MCP servers. At most 3 requests wait at once and 10 are made a day.
- **Offer your waiting permission requests** as Allow and Deny buttons, in a direct message to you only.

Buttons pressed by anyone but you change nothing. After updating to 0.28.0, update your Slack app from the new manifest once (it adds the `im:write` scope and turns on buttons), then press **I updated it** in Connectors. Before going back to 0.27.0 or older, press **Prepare to downgrade** in Connectors: it removes workspace requests, which older versions cannot read.

### Owner commands in Slack

Use the current manifest from Settings → Connectors → Slack. App Home and pushpins need the Home tab, `app_home_opened`, `reaction_added` and `reactions:read`. Uploads require `files:read`. Update App Manifest, reinstall to approve changed scopes and click **I updated it**.

Enable Slack and **Allow owner commands** for the bot locally. This setting defaults to off. Verify the connected owner’s Slack member ID first. Anyone using that Slack account can request work on this computer. Use a distinct handle of up to 40 letters, digits or hyphens. Only the connected owner can send commands, in a direct message to the app. Ordinary conversations still use the existing Claude chat path. No Hub is required.

Example commands use the handle `reporter`. Send `!reporter help` to see the syntax. The Home tab lists agents, waiting approvals and open items. Press Refresh for a new snapshot. It shows up to 20 bots and eight agents and tasks per bot. Slack retains messages and published views, so keep sensitive material out of titles.

| Owner DM | Result |
|---|---|
| `!reporter agents` | Lists up to 25 agents belonging to this bot. Copy the full ID. |
| `!reporter follow ID` | Posts turn changes and permission requests in that DM thread. While work runs, samples the latest tool name and status about once a minute. No tool arguments or output. Use `unfollow ID` to stop. Limit 20 per bot. |
| `!reporter notify on` | Sends private completion and failure notices for the bot’s turns, excluding memory upkeep and look-around runs. Use `notify off` to stop. |
| `!reporter report standup 04:00` | Sends a daily summary at 04:00 UTC. Use `pending` for open tasks or `weekly` for a Monday build summary. Replace the time with `now` to preview or `off` to cancel. |
| `!reporter start claude Investigate failing tests` | Shows the exact launch for confirmation. Starts in a new git worktree from the bot folder. Substitute `codex` or `opencode`. |
| `!reporter stop ID` | Interrupts the active turn and reopens the session. It cannot undo completed changes. |
| `!reporter resume ID` | Asks an idle agent to continue. |
| `!reporter redirect ID Check the parser first` | Interrupts the current turn and sends a replacement task. |
| `!reporter pr show owner/repo#42` | Shows additions, deletions and up to eight changed files. Requires a connected GitHub account and an enabled repository on this bot. |
| `!reporter pr ci owner/repo#42` | Reads up to eight checks and eight commit statuses for the current head. Run again to refresh. |
| `!reporter pr review owner/repo#42 login` | Requests a review from that GitHub user after confirmation. |
| `!reporter monitor C123ABC on` | Watches this channel for possible incidents, action items and unanswered questions. Invite the app first. Use `off` to stop and clear outstanding questions. |

**Permissions and uploads.** Agent control and reviewer requests require a single-use confirmation within five minutes. Only this bot’s Slack workspace agents in supported modes accept control. Claude uses default permissions, Codex uses auto and can edit files and run commands, and OpenCode uses plan mode with auto-accept disabled. The host must offer the mode and model. A worktree separates edits but does not isolate credentials or network access.

Attach up to three Slack uploads to a start or redirect DM. Supported screenshots are PNG and JPEG up to 2 MiB each. UTF-8 plain text, logs, Markdown, CSV and JSON are limited to 64 KiB each. PDFs and external links are unsupported. After confirmation the provider receives the files. Redact secrets first.

**Channel signals.** One bot can monitor a given channel. The bot’s channel restrictions still apply. React with `:pushpin:` as the owner to create a planned item from a message. Its title includes up to 200 characters and the item links back to Slack. Removing a reaction does not delete the item. Incident, outage, severity labels, TODO, action item and follow-up keywords trigger private alerts. These rules can miss or misclassify messages. A top-level question ending in a question mark triggers a reminder after 30 minutes without an observed human thread reply. Keep up to 100 recent questions and send up to eight reminders per poll.

**Reports and recovery.** Reports use item numbers and counts. The weekly summary includes retained automation outcomes from the last seven days. To report a build verdict, name an automation with the word “build” and end its result with a standalone `Build: passed` or `Build: failed` line. Without a matching result the verdict is unknown.

Keep Paseo running. Scheduled slots have a five-minute delivery window. The connector records each attempt before sending. A failed or interrupted send may be missed. Check the connector and actual target before repeating a command. Restarting expires confirmation buttons. Disconnecting Slack clears subscriptions. Disabling owner commands suspends them. Drain work and back up Botwise before downgrading, because older writers can drop these settings.

## Setup and limits

- Requires Paseo 0.21.1 or later. Look around needs Claude Code; exact-duplicate memory cleanup works locally without a model. OpenCode can be selected but is untested; ACP agents cannot be used.
- Bot files live in `plugin-data/botwise` under the daemon's Paseo home. Deleting a bot archives its chats (interrupting running work), then moves its folder to `plugin-data/botwise/trash`. Chat history is kept. Bot-only plain-folder workspaces are archived; shared workspaces, workspaces with terminals, and git checkouts/worktrees stay open. If cleanup fails before the move, the bot stays and the error names partial progress. After the move, remaining cleanup issues are warnings. On plugin startup, the same cleanup also handles chats of bots already in trash, excluding ids that still have a current bot folder.
- Automations, look around and tidy memory run while the Paseo daemon runs; a run missed by less than 30 minutes still runs.
- Not in Botwise (no Paseo plugin surface for them): per-bot Slack apps, bot groups across computers, sharing bots by link, and importing from other bot apps.
- Source credits and licenses are listed in the repository's README.
