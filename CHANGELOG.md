# Changelog

## 1.0.1 - 2026-11-29

- Fix installation from GitHub and the registry: server code no longer imports types from `@getpaseo/client`, which is not available when Paseo builds a managed checkout.

## 1.0.0 - 2026-11-29

- Bots: named agent roles with a purpose, agent, model, permission mode and working folder.
- Instructions (`SOUL.md`) and memory (`MEMORY.md`) as plain Markdown files, delivered to the agent when a chat starts, resumes or reloads.
- `bot_remember` tool for chats started in Paseo; chats started from outside Paseo get read-only memory.
- Bot page with a "Needs you" list of conversations waiting for approval or stopped with an error.
- Hub trigger template that binds Slack, GitHub, Linear, schedule and webhook runs to a bot with `PASEO_BOT`.
