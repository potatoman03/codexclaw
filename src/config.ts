import { homedir } from "node:os";
import { join } from "node:path";
import type { CodexClawConfig } from "./types.js";

const DEFAULT_PROTECTED_PATTERNS = [
  "/.ssh/",
  "/.gnupg/",
  "/.aws/",
  "/.config/gh/",
  "/Library/Keychains/",
  "/Library/Application Support/Google/Chrome/",
  "/Library/Application Support/BraveSoftware/",
  "/Library/Application Support/Firefox/",
  "/Library/Application Support/1Password/",
  "/Library/Application Support/Bitwarden/",
  "/.Trash/",
  "/private/",
  "/System/",
  "/Library/",
  ".env",
  "id_rsa",
  "id_ed25519",
  "wallet",
  "cookies",
  "token",
  "secret",
  "credential",
  "password"
];

function defaultUserSpaceRoots(): string[] {
  return [homedir()];
}

export function defaultConfig(): CodexClawConfig {
  const stateDir = process.env.CODEXCLAW_STATE_DIR ?? join(homedir(), ".codexclaw");
  const allowedUsers = (process.env.CODEXCLAW_ALLOWED_TELEGRAM_USERS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const userSpaceRoots = process.env.CODEXCLAW_USER_SPACE_ROOTS
    ? process.env.CODEXCLAW_USER_SPACE_ROOTS
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : defaultUserSpaceRoots();

  return {
    launchAgentLabel: process.env.CODEXCLAW_LAUNCH_AGENT_LABEL ?? "com.codexclaw",
    telegramBotTokenEnv: process.env.CODEXCLAW_TELEGRAM_TOKEN_ENV ?? "TELEGRAM_BOT_TOKEN",
    allowedTelegramUserIds: allowedUsers,
    codexBinary:
      process.env.CODEXCLAW_CODEX_BINARY ??
      "/Applications/Codex.app/Contents/Resources/codex",
    model: process.env.CODEXCLAW_MODEL ?? "gpt-5.4",
    reasoningEffort:
      (process.env.CODEXCLAW_REASONING_EFFORT as CodexClawConfig["reasoningEffort"]) ??
      "medium",
    userSpaceRoots,
    protectedPathPatterns: DEFAULT_PROTECTED_PATTERNS,
    stateDir,
    auditDbPath: process.env.CODEXCLAW_AUDIT_DB ?? join(stateDir, "audit.sqlite"),
    attachmentDir: process.env.CODEXCLAW_ATTACHMENT_DIR ?? join(stateDir, "attachments"),
    recordingDir: process.env.CODEXCLAW_RECORDING_DIR ?? join(stateDir, "recordings"),
    appServerPort: process.env.CODEXCLAW_APP_SERVER_PORT
      ? Number(process.env.CODEXCLAW_APP_SERVER_PORT)
      : undefined,
    approvalTimeoutMs: Number(process.env.CODEXCLAW_APPROVAL_TIMEOUT_MS ?? 120_000),
    maxTelegramMessageChars: Number(process.env.CODEXCLAW_MAX_MESSAGE_CHARS ?? 3500),
    heartbeatIntervalMs: Number(process.env.CODEXCLAW_HEARTBEAT_INTERVAL_MS ?? 30 * 60 * 1000),
    heartbeatTelegramDefault: process.env.CODEXCLAW_HEARTBEAT_TELEGRAM === "1",
    autoApproval: {
      safeAutoOnly: true,
      allowNormalReads: true,
      allowNormalWrites: true,
      allowNormalShell: true,
      allowWebAndMcp: true,
      promptForSecrets: true,
      promptForDestructiveOps: true,
      promptForExternalSend: true,
      promptForSystemChanges: true,
      promptForPurchases: true,
      promptForCredentialEntry: true
    }
  };
}

export function telegramToken(config: CodexClawConfig): string {
  const value = process.env[config.telegramBotTokenEnv];
  if (!value) {
    throw new Error(`Missing Telegram bot token env var: ${config.telegramBotTokenEnv}`);
  }
  return value;
}
