# botwise-paseo-plugin

Requires Paseo 0.19.1 or later. An awaited follow-up to an existing Home Chat resolves after the daemon accepts it into its queue, not after the bot finishes. A failed or uncertain acceptance is reported without retrying. Connector scheduling and item-answer boolean results retain their existing contracts.

Botwise is a Paseo plugin for named bots with plain-file instructions and memory, numbered items with questions and suggested replies, automations, look around, nightly memory upkeep, workers in git worktrees, and its own Slack, GitHub and Jira connectors. What it does for the user is in `OVERVIEW.md`.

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

`client/bot-chats.tsx` is a second sidebar header item, fed by `botwise.chats` using the attention feed's shared scan. A device setting selects attention or recency ordering. Sorting happens before the sidebar cap, independently for each subscriber. All returned chats scroll immediately inside a viewport measured from five rows, capped to 50% of the window. Sidebar items cannot open a chat, so a row opens the `open-chat` screen, which calls `navigation.openAgent`.

Rows read each chat's workspace (branch, name, line counts) from the app's own state with `useWorkspace`, and the bot's latest message from the chat's timeline (`client/chat-preview.ts`), refetched when the chat's `updatedAt` changes. Hover tooltips come from `client/tooltip.ts` (web only, none on touch screens).

On web, `client/rail-lift.ts` moves the section's element into the column that holds the workspace list: Paseo's list column (after `sidebar-nav-scroll`), a plugin sidebar view (`plugin-sidebar-view`, such as Morphise's), or Morphise's app rail content column (`data-morphise-rail="content"`). It prepends once when the destination changes, without competing with sections added later. Replacing the sidebar view keeps the chats attached; unmount restores React's original parent. Native keeps the item where Paseo places it. Botwise works without Morphise. Morphise 0.90.6 fixes tile and split navigation around the empty Botwise anchor; older Morphise versions can still fall back to stacked navigation.

## Develop

Background automation runs use fresh hidden agents and deliver their tracked turn's report to Home Chat. Completion claims delivery inside the serialized automation store; ambiguous sends and interrupted delivery remain uncertain and are never replayed automatically. Accepted sends archive the run agent; archive errors retain sent status. Newly created Home Chats are hidden but accessible through Botwise, while existing ones are reused. Tool injection must be enabled in Paseo for Botwise tools to reach agents.

Before reloading/updating the plugin, wait for tracked runs and deliveries to finish: startup recovery intentionally marks active tracking unknown. Before downgrading below 2.9.0, back up bot data and convert every background run mode in both automations.json and automation-save proposals in proposals.json (including applied/rejected history) to a supported mode. Review those conversions before installing old code; changing automations alone is insufficient.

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

## Agents started with PASEO_BOT

Any agent created with the environment variable `PASEO_BOT=<botId>` (for example by a script, or a Paseo Hub trigger you write yourself) is bound to that bot as an `env` chat: bot rules, read-only memory, item tools only. Botwise no longer generates Hub trigger files; its own Slack, GitHub and Jira connectors replace them.

## Remove

`paseo plugin remove botwise` stops the plugin and keeps this folder and the bot files. Agents bound to a bot keep their metadata and stop receiving bot instructions the next time they open.
