# botwise-paseo-plugin

Botwise is a Paseo plugin that ports Orca's "Bots" idea: named agent roles with plain-file instructions and memory, native Paseo chats, a "Needs you" list, and Hub triggers bound to a bot. What it does for the user is in `OVERVIEW.md`.

## Ownership

| Owner | Owns |
| --- | --- |
| This plugin | Bot records and files, the instruction hook, the `bot_remember` tool, the Botwise screens, the trigger template |
| Paseo | Agents, chats, permissions, workspaces and worktrees |
| Paseo Hub | Slack, GitHub, Linear, schedule and webhook events, sender allowlists, replies |

An agent is bound to a bot by agent metadata `botwise: { botId, source? }`. The app sets it when you start a chat. A Hub trigger sets the launch environment value `PASEO_BOT=<botId>`, and the `agent.create.before` hook turns it into metadata with `source: "env"`. Env-bound agents get read-only memory.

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

## Connect a bot to Hub

Hub is not connected on this daemon today (`paseo hub status` reports `not_connected`). To connect it:

1. `paseo hub login`, then `paseo hub connect`.
2. `paseo hub permissions grant hub.execute`. This lets Hub start agents anywhere on this daemon, not only for bots.
3. On the bot page, pick a source, copy the trigger into `.paseo/triggers/` of a repository, and replace every `REPLACE_WITH` value. Keep `from_users` to people you trust at your keyboard.
4. `paseo hub deploy --dry-run`, then `paseo hub deploy`.
5. Trigger it once, then open the bot page: the run should appear under Conversations. If it does not, run `paseo plugin logs botwise` and look for `bound new agent to <botId> via PASEO_BOT`.

Tested on 2026-11-29 with a self-hosted Hub (`@getpaseo/hub` 0.12.0), Paseo 0.18.1 and Codex, using the generated webhook trigger with only the daemon name filled in. Hub validated and deployed it; a webhook delivery started an agent bound to the bot with read-only memory; the agent answered from the bot's instructions and memory; the run appeared on the bot page; webhook text asking it to save a rule did not change memory; with the bot turned off, Hub's run failed with "Bot <name> is turned off". Slack, GitHub and Linear triggers use the same `run.env` binding but were not run, because they need those apps connected to Hub.

## Remove

`paseo plugin remove botwise` stops the plugin and keeps this folder and the bot files. Agents bound to a bot keep their metadata and stop receiving bot instructions the next time they open.
