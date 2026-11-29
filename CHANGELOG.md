# Changelog

## 1.2.1 - 2026-11-30

- The sidebar's Bots item no longer disappears when it has nothing to list. With no bots it shows "Bots / Create your first bot"; when nothing needs you it shows "Bots / Nothing needs you · N bots". Both open the Botwise screen.
- When the list shows, an arrow beside the "Bots" heading opens the Botwise screen.
- Works the same with and without Morphise; with Morphise's Tiles layout, the tiles stay as they are.

## 1.2.0 - 2026-11-30

- Choose what the sidebar's Bots list shows: only bots that need you (the default) or all bots. Set it in Settings > Plugins > Botwise > Sidebar, or with "Botwise: choose which bots the sidebar shows" in the Command Center. The choice is saved per device.
- With All bots, bots that need you come first, then the rest by name; each row says how many conversations the bot has. The heading count shows how many bots need you.

## 1.1.1 - 2026-11-30

- Fix the sidebar Bots list showing a conversation as waiting after it was answered, when the sidebar was opened again later. A newly opened sidebar now reads the current state from the daemon.
- Verified with and without Morphise: on plain Paseo the list sits at the end of the top navigation, above Workspaces.

## 1.1.0 - 2026-11-29

- The sidebar shows a "Bots" list only when a bot has a conversation that needs you: waiting for approval or stopped with an error. It replaces the always-visible Botwise sidebar button; open the Botwise screen from the Command Center.
- The list comes from the daemon, which sees pending approvals, and updates when a bot conversation starts, ends, asks for permission or gets an answer, with a 15-second check while the sidebar is open.
- With Morphise 0.81.1 or later, the list sits above Morphise's sidebar toolbar without changing its tile layout.

## 1.0.1 - 2026-11-29

- Fix installation from GitHub and the registry: server code no longer imports types from `@getpaseo/client`, which is not available when Paseo builds a managed checkout.

## 1.0.0 - 2026-11-29

- Bots: named agent roles with a purpose, agent, model, permission mode and working folder.
- Instructions (`SOUL.md`) and memory (`MEMORY.md`) as plain Markdown files, delivered to the agent when a chat starts, resumes or reloads.
- `bot_remember` tool for chats started in Paseo; chats started from outside Paseo get read-only memory.
- Bot page with a "Needs you" list of conversations waiting for approval or stopped with an error.
- Hub trigger template that binds Slack, GitHub, Linear, schedule and webhook runs to a bot with `PASEO_BOT`.
