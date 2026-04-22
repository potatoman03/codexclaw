# CodexClaw

CodexClaw is a local macOS daemon that lets an approved Telegram DM control Codex through the Codex app-server. Telegram is the remote UI; Codex remains the execution authority for files, shell, plugins, MCP, web, and computer-use.

## Quick Start

1. Create a Telegram bot with BotFather.
2. Export the token and your numeric Telegram user ID:

```bash
export TELEGRAM_BOT_TOKEN="..."
export CODEXCLAW_ALLOWED_TELEGRAM_USERS="123456789"
```

Optional: add extra writable roots beyond your home directory:

```bash
export CODEXCLAW_USER_SPACE_ROOTS="$HOME,/Volumes/WorkDrive"
```

3. Install dependencies and build:

```bash
npm install
npm run build
```

4. Run locally:

```bash
npm start
```

5. Optional always-on install:

```bash
npm run install-agent
npm run agent:start
```

## Emergency Commands

Normal use is natural language. These shortcuts are always accepted:

- `/status`
- `/stop`
- `/lock`

Unlock requires restarting the daemon locally or deleting the lock state from the configured state directory.

## Presence

CodexClaw keeps a small local identity and heartbeat state at `~/.codexclaw/soul.json`.
The agent personality and heartbeat rules live in Markdown under `soul/` and are loaded into every Codex turn.

Natural prompts handled locally:

- `who are you?`
- `pulse`
- `heartbeat on`
- `heartbeat off`

## Streaming

CodexClaw streams an operational run log over Telegram. It reports turn starts, thread changes, commands, MCP/tool activity, approvals, artifacts, errors, and completion. It does not stream hidden reasoning or chain-of-thought.

## Screen Recordings

CodexClaw can record the Mac screen through macOS `screencapture` after Telegram approval. Recordings are saved under `~/.codexclaw/recordings/` and sent back to Telegram as `.mov` documents when complete.

Examples:

- `record my screen for 10 seconds`
- `/record 30`
- `stop recording`
- `send last recording`
- `/record status`

Screen recording defaults to no microphone audio. `/stop` and `/lock` stop any active recording and clear pending recording approvals.

## Safety Model

CodexClaw allows broad user-space access under your home directory and any extra roots you configure through `CODEXCLAW_USER_SPACE_ROOTS`, but protects secrets, browser profiles, system paths, destructive operations, external exfiltration, purchases, and credential entry. Safe requests are auto-approved within policy; sensitive requests are sent to Telegram for explicit approval.
