# botwise-paseo-plugin

Botwise is a Paseo plugin that replicates Orca Bots (https://orca.dev/bots): named bots with plain-file instructions and memory, numbered items with questions and suggested replies, automations, look around, nightly memory upkeep, workers in git worktrees, and its own Slack, GitHub and Jira connectors (Paseo Hub triggers remain as an option). What it does for the user is in `OVERVIEW.md`.

The 24 template definitions (`shared/templates.ts`), the template skills (`server/template-skills.ts`) and the adapted bot rules (`server/prompt.ts`) come from Orca, MIT licensed; the licence is in `assets/orca/LICENSE`. The bot pictures (`client/avatars.ts`) are drawn for Botwise. The provider marks (`client/provider-icons.ts`) are adapted from Paseo's own icons, Apache 2.0; the licence is in `assets/paseo/LICENSE`.

## Ownership

| Owner | Owns |
| --- | --- |
| This plugin | Bot records and files (bot.json, SOUL.md, MEMORY.md, items.json, automations.json, suggestions.json, memory-history.json, skills/), the instruction hook, the bot tools, the scheduler (automations, look around, tidy memory), the Botwise screens, the trigger template, the Slack, GitHub and Jira connectors (`server/connectors/`) |
| Paseo | Agents, chats, permissions, workspaces and worktrees |
| Paseo Hub (optional) | Hub trigger events, sender allowlists and replies, for owners who deploy Hub triggers |

An agent is bound to a bot by agent metadata `botwise: { botId, source?, thread? }`. `thread` is set only on chats a connector starts. The source decides what it gets (`shared/bots.ts`, `BINDING_SOURCES`):

| Source | Started by | Instructions | Tools |
| --- | --- | --- | --- |
| `app` (or none) | You, an automation, the composer picker | bot rules, SOUL.md, MEMORY.md | items, memory, automations, workers, instructions |
| `env` | A connector (Slack, GitHub, Jira) or a Hub trigger (`PASEO_BOT`) | bot rules, read-only memory | items; connector chats also get `bot_reply` and run in Claude `default` mode (Codex has no mode that asks first, so it cannot take connector chats) |
| `look` | Look around | read-only look around | `bot_suggest`; provider read-only mode; any write request is denied |
| `tidy` | Tidy memory | tidy framing | none; output validated before it is written |
| `worker` | `bot_worker_start` | none | none |

The scheduler runs inside the plugin server process. It takes the daemon connection the plugin process shares with every handler, from the first hook, RPC or subscription call; the sidebar pings it when the app opens.

## Bots section (open bot chats)

`client/bot-chats.tsx` is a second sidebar header item, fed by the same `botwise.attention` subscription as the Bots item (its event now carries `chats`, the 30 newest open bot chats, from the scan the feed already makes). Sidebar items cannot open a chat, so a row opens the `open-chat` screen, which calls `navigation.openAgent`.

Rows read each chat's workspace (branch, name, line counts) from the app's own state with `useWorkspace`, and the bot's latest message from the chat's timeline (`client/chat-preview.ts`), refetched when the chat's `updatedAt` changes. Hover tooltips come from `client/tooltip.ts` (web only, none on touch screens).

On web, `client/rail-lift.ts` moves the section's element to the top of the column that holds the workspace list, so it sits directly above the list and its toolbar whatever header rows other plugins add: Paseo's list column (after `sidebar-nav-scroll`), a plugin sidebar view (`plugin-sidebar-view`, such as Morphise's), or Morphise's app rail content column (`data-morphise-rail="content"`). It is put back under its own anchor when the item unmounts. Native keeps the item where Paseo places it.

## Develop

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

- `slack.ts`: Socket Mode (`apps.connections.open`, then a WebSocket; every envelope is acknowledged), the app manifest, event filtering, `chat.postMessage`.
- `github.ts`: `GET /repos/{o}/{r}/issues/comments?since=` per listed repo, with ETags; a line starting `/<handle>` asks a bot.
- `jira.ts`: `POST /rest/api/3/search/jql` for issues updated in the listed projects, then `GET /rest/api/3/issue/{key}/comment`; replies in Atlassian Document Format.
- `router.ts`: picks the bot, checks Who can ask (exact, per service), rate limits new chats (10 per sender and 30 per connector per hour), and starts or continues one chat per thread.
- `vault.ts`: `<data>/connectors/credentials.json` and `state.json`, both mode 0600. Tokens never reach the client, a prompt or a log.
- `manager.ts`: the Slack socket, the 60 s poll loop, replies and connect/disconnect.

`bot_reply` posts only when the vault's thread map says this exact agent was started for that thread; the agent's metadata alone is not trusted. Each reply waits for the owner's approval (it could carry what the bot read), at most 10 per thread per hour. Events for one thread are routed one at a time; messages to an existing chat are queued and sent when it is idle. Botwise's own GitHub and Jira comments are recorded as seen, and lines starting with `/` in replies are neutralized, so a reply never wakes a bot.

Verified live on a test daemon: GitHub connect through the `gh` login and a poll of a real repo (ETag stored, no posts). Slack and Jira were not run against real accounts (no workspace or site available); they are covered by unit tests against the documented payloads.

## Connect a bot to Hub (optional)

Hub is not connected on this daemon today (`paseo hub status` reports `not_connected`). To connect it:

1. `paseo hub login`, then `paseo hub connect`.
2. `paseo hub permissions grant hub.execute`. This lets Hub start agents anywhere on this daemon, not only for bots.
3. On the bot page, pick a source, copy the trigger into `.paseo/triggers/` of a repository, and replace every `REPLACE_WITH` value. Keep `from_users` to people you trust at your keyboard.
4. `paseo hub deploy --dry-run`, then `paseo hub deploy`.
5. Trigger it once, then open the bot page: the run should appear under Conversations. If it does not, run `paseo plugin logs botwise` and look for `bound new agent to <botId> via PASEO_BOT`.

Tested on 2026-11-29 with a self-hosted Hub (`@getpaseo/hub` 0.12.0), Paseo 0.18.1 and Codex, using the generated webhook trigger with only the daemon name filled in. Hub validated and deployed it; a webhook delivery started an agent bound to the bot with read-only memory; the agent answered from the bot's instructions and memory; the run appeared on the bot page; webhook text asking it to save a rule did not change memory; with the bot turned off, Hub's run failed with "Bot <name> is turned off". Slack, GitHub and Linear triggers use the same `run.env` binding but were not run, because they need those apps connected to Hub.

## Remove

`paseo plugin remove botwise` stops the plugin and keeps this folder and the bot files. Agents bound to a bot keep their metadata and stop receiving bot instructions the next time they open.
