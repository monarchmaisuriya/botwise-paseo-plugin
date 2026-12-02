Botwise brings Orca-style bots to Paseo. A bot has a name, a picture, a purpose, its own instructions (`SOUL.md`) and memory (`MEMORY.md`), and works on this computer with your own Claude Code or Codex. It keeps track of everything it does for you as numbered items, asks you when it needs a decision, runs automations on a schedule, looks around for next steps, and tidies its memory overnight.

## Create a bot

Open **Bots** in the sidebar and select **New bot**: give it a name and a picture (20 robot faces, 11 colors), optionally say who it is and what it does, and check where it runs (**Change** picks another agent, model, permissions or folder). Nothing is created until you select **Create**. Or select **Templates** and pick one of Orca's 24 jobs (Pull request review, CI failures, Daily standup notes, Release notes and more): it comes with its purpose, its skills, and its schedules turned off.

A new bot greets you in its Home Chat and asks what to work on first. It does one small piece right away, then writes down what it is for.

## Its Home

Each bot's page has **Home**, **Chats**, **Connectors** and **Settings**. Home shows, in order:

- **Needs you**: items waiting on your decision, and chats waiting for your approval. Open an item to see its question with suggested replies (the bot marks one **Recommended**), or answer in your own words. Your answer goes to the bot's chat and the item moves to In progress. Approvals whose command, URL or note is fully shown can be allowed or denied right there.
- **In progress**, **Waiting** (with what it waits on), **Planned** and **Closed** items, numbered per bot. An item shows what "done" means, its chat and workers, and an activity log.
- **Suggestions** from looking around, each with **Start** and **Dismiss**, and **Look now**.
- **Automations** with when they run next, **Pause** / **Turn on** and **Run now**. Ask the bot in chat ("every weekday at 9") or add one here.
- **Up next**: when it next looks around and tidies its memory.

## What runs without you asking

- **Look around**: by default every 4 hours from 8 AM to 8 PM on weekdays, a read-only run that lists next steps under Suggestions. Anything that would write, run or send is refused.
- **Tidy memory**: after a day with new chats, after 3 AM, a run with no tools merges and drops memory lines. Every memory change is listed in **Settings → Soul and memory → History** with **Undo**.

Both use your agent plan and need a Claude Code bot: they run in Claude's read-only plan mode, and Codex in Paseo has no read-only mode Botwise can select. Bots made before Botwise 2.0 start with both off; turn them on in Settings.

## Bots in the sidebar

A **Bots** section sits right above your workspaces and their toolbar. Its heading shows how many bot chats are open, with "waiting" and "working" badges, plus buttons for **New bot** and **Open Botwise**. Each chat row has three lines, like a chat row in Paseo or Morphise:

1. The bot's picture (with a dot while it works or waits) and, under it, the provider's mark (Claude, Codex and others; hover it for the model); then a status icon when it matters, the chat's name and how long ago it changed.
2. The bot and its state ("Needs your approval", "Working", "Stopped with an error"), then the bot's latest message.
3. The branch or workspace, lines changed, "From outside" for chats from Slack, GitHub, Jira or Hub, and the number of waiting requests when there is more than one.

Chats waiting for you come first, with a coloured edge. Select the bot's picture to open the bot's page. Hover a row and select **…** (or right-click it, or long-press on a phone) for a menu: Open chat, Open the bot, All of its chats, Bot settings, Copy chat ID, Archive chat. Hover any row, button or menu item for a tooltip: a row's tooltip lists everything about the chat, including its provider, model and project. Five show at first; **Show more** lists up to 30, and a link opens Botwise when there are more. Select a row to open that chat. The section hides when no bot chat is open, and you can move or hide it in Paseo's sidebar settings.

It stays above the workspaces in Paseo's own sidebar, in Morphise's sidebar, and with Morphise's app rail. The entry above it (the list of your bots that need you) is labelled **Botwise**.

## Code work and safety

For code changes the bot starts a worker: a new agent in its own git worktree on a new branch, linked to the item, so changes stay out of your checkout. Chats started from outside Paseo (Slack, GitHub, Jira, or Hub triggers) can read memory but cannot change it, start workers or create automations, and every command or file change in them waits for your approval. Automations a bot creates without your asking start paused. A paused bot runs nothing until you resume it.

## Reach it from Slack, GitHub or Jira

Botwise connects to Slack, GitHub and Jira itself, from this computer; nothing else is needed. In the **Connectors** tab, connect each once (for all bots), then turn it on per bot with a handle and the places it listens:

- **Slack**: create a Slack app from the manifest Botwise gives you (Socket Mode, no public URL), then paste its bot token (`xoxb-`), app-level token (`xapp-`) and your member ID. Mention the app in a channel, starting with the bot's handle, or send it a direct message. Later replies in that thread reach the same chat.
- **GitHub**: uses your GitHub CLI login (or a classic token with `repo`). In the repositories you list, comment with a line starting `/<handle>`. Checked every minute.
- **Jira Cloud**: your site, Atlassian email and API token. In the projects you list, comment with a line starting `/<handle>`. Checked every minute.

Each thread or issue gets one chat; the bot answers there with `bot_reply`, signed with its name, after you approve the reply in Needs you. Connectors need a Claude Code bot: Codex in Paseo has no mode that asks before acting. Only you and the people in **Who can ask** (written `slack:U0123`, `github:login`, `jira:<account ID>`) can start or steer a chat; anyone else's message is listed under Recent messages and never reaches the bot. Replies cannot ping `@channel`, `@here` or GitHub users. Slack messages sent while Paseo is not running are missed; GitHub and Jira catch up on the last 24 hours. Tokens are kept in a file only you can read and are never shown again.

Paseo Hub triggers are still available under **Advanced** for anyone already using Hub.

## Setup and limits

- Requires Paseo 0.18.1 or later. Look around and tidy memory need Claude Code. OpenCode can be selected but is untested; ACP agents cannot be used.
- Bot files live in `plugin-data/botwise` under the daemon's Paseo home; deleting a bot moves its folder to `plugin-data/botwise/trash`.
- Automations, look around and tidy memory run while the Paseo daemon runs; a run missed by less than 30 minutes still runs.
- Not in Botwise (no Paseo plugin surface for them): Orca Cloud's per-bot Slack apps, bot groups across computers, sharing bots by link, and importing from other bot apps.
- Template texts and template skills come from Orca (MIT, `assets/orca/LICENSE`). The bot pictures are Botwise's own. The provider marks are adapted from Paseo (Apache 2.0, `assets/paseo/LICENSE`); they identify their products, and no endorsement is claimed.
