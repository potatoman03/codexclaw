# Operating CodexClaw

## Setup

Create a Telegram bot, then set:

```bash
export TELEGRAM_BOT_TOKEN="..."
export CODEXCLAW_ALLOWED_TELEGRAM_USERS="123456789"
```

For LaunchAgent use, make the token available to launchd before starting:

```bash
launchctl setenv TELEGRAM_BOT_TOKEN "$TELEGRAM_BOT_TOKEN"
launchctl setenv CODEXCLAW_ALLOWED_TELEGRAM_USERS "$CODEXCLAW_ALLOWED_TELEGRAM_USERS"
```

Optional: add extra file roots beyond your home directory:

```bash
export CODEXCLAW_USER_SPACE_ROOTS="$HOME,/Volumes/WorkDrive"
```

Build and install:

```bash
npm install
npm run build
npm run install-agent
npm run agent:start
```

## Natural Language Examples

- `What is your status?`
- `Start a new thread about my current project.`
- `Switch to the deployment thread.`
- `Find the latest PDF in Downloads and summarize it.`
- `Run the tests in the current repo and summarize failures.`
- `Use my computer to take a screenshot and describe what is visible.`
- `Search the web for the latest docs and update me.`
- `Who are you?`
- `Pulse.`
- `Heartbeat on.`
- `Heartbeat off.`

Emergency shortcuts:

- `/status`
- `/stop`
- `/lock`

## Logs

- Daemon logs: `~/Library/Logs/CodexClaw/codexclaw.log`
- LaunchAgent stdout/stderr: `~/Library/Logs/CodexClaw/launchagent.*.log`
- Audit DB: `~/.codexclaw/audit.sqlite`
- Soul/heartbeat state: `~/.codexclaw/soul.json`

## Soul Prompt Files

CodexClaw loads these Markdown files into every turn:

- `soul/identity.md`
- `soul/heartbeat.md`
- `soul/personality.md`
- `soul/streaming.md`

Edit these files to tune the runtime identity, heartbeat behavior, and Telegram progress style. Restart the LaunchAgent after editing TypeScript; Markdown prompt changes are read on each new turn.

## Telegram Streaming

The bot sends a live operational stream:

- `Started`: a turn or item began.
- `Working`: plan or progress changed.
- `Command`: command output chunks.
- `Tool`: MCP/plugin/tool progress.
- `Approval`: auto-approval or manual approval request.
- `Artifact`: file/image output.
- `Done`: completion.
- `Blocked`: policy or permission issue.

It streams operational telemetry only, not hidden chain-of-thought.

## Permissions

Computer-use may require macOS Screen Recording and Accessibility permissions for the relevant Codex helper app. Full Disk Access may be needed for protected user folders. CodexClaw reports likely missing setup via:

```bash
npm run doctor
```
