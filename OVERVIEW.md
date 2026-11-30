Botwise gives Paseo named, reusable agent roles. A bot has a name, a purpose, an agent and model, a working folder, and two plain Markdown files: instructions (`SOUL.md`) and memory (`MEMORY.md`). Every chat you start from a bot is a normal Paseo agent that already knows its job, so you can start a fresh conversation for each task without repeating yourself.

## How it works

When an agent bound to a bot opens, Botwise adds the bot's identity, instructions and memory to the agent's system instructions. This happens when the chat starts, when it resumes after a restart, and when it reloads. Edits to the files reach a conversation the next time it opens.

Start a bot chat from the bot's page, or pick the bot in the "Bot" menu of any new chat's composer; the composer then uses the bot's agent, model and permissions. Workspace rows in the sidebar name the bot working there.

Chats you start in Paseo can save short facts with a `bot_remember` tool; each note records which chat saved it. Conversations started from outside Paseo read the memory but cannot write it, so text from other people cannot change what every later conversation reads. Every save of instructions or memory keeps the text it replaced, and the last 20 versions of each file can be loaded back.

The Bots screen opens with "Needs you": every bot conversation waiting for your approval or stopped with an error. When a request is fully visible on the card (a shell command, a URL, a search or a memory note), you can Allow or Deny it there. File edits, plans and questions open the chat, because the card cannot show everything they cover. Each bot page has Activity, Instructions, Memory, Triggers and Settings tabs. New bots can start from a template: PR reviewer, Bug triager, CI fixer or Release notes writer.

A bot conversation that runs in the background (for example a Hub run with `background: true`) sends a notification when it needs approval or fails, because Paseo does not notify for background agents itself.

The sidebar has a "Bots" list. By default it lists only bots with a conversation that needs you; when nothing does, it shows a single "Bots" row that opens the Botwise screen, and with no bots yet it offers to create the first one. In Botwise's settings you can choose to list all bots instead; that choice is saved on each device. Open the Botwise screen from the Command Center with "Open Botwise".

## Reach a bot from Slack, GitHub, Linear or a schedule

Botwise does not connect to those services itself. Paseo Hub does. The bot page produces a Hub trigger file that starts agents with the environment value `PASEO_BOT` set to the bot's id. Botwise turns that value into the bot binding when the agent is created. You fill in the placeholders, such as the daemon name and the allowed users, and deploy the trigger with Hub.

## Setup and limits

- Requires Paseo 0.18.1 or later on the daemon and the app.
- Supported agents: Claude Code and Codex. OpenCode can be selected but its instruction delivery has not been tested. ACP agents cannot be used, because they do not receive system instructions.
- Bot files live in `plugin-data/botwise` under the daemon's Paseo home. Removing a bot moves its folder to `plugin-data/botwise/trash`. Nothing is deleted.
- Instructions and memory are each limited to 32,000 characters, and a memory note to 1,000.
- The bot list scans the newest 1,000 agents for conversations.
- Turning a bot off blocks new conversations from the app and from Hub. Existing conversations keep their instructions. Hub triggers must be paused in Hub.
- Botwise stores no credentials and makes no network requests of its own. Instructions, memory and conversation text go to the agent provider you choose for the bot, as with any Paseo agent.
