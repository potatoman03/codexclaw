import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { CodexClawConfig } from "./types.js";
import { logDir } from "./logger.js";

export class PermissionDoctor {
  constructor(private readonly config: CodexClawConfig) {}

  report(): string {
    const tokenPresent = Boolean(process.env[this.config.telegramBotTokenEnv]);
    const allowedUsers = this.config.allowedTelegramUserIds.length > 0;
    const codexPresent = existsSync(this.config.codexBinary);
    const screencapturePresent = existsSync("/usr/sbin/screencapture");
    const computerUseConfigured = existsSync(
      join(
        homedir(),
        ".codex",
        "plugins",
        "cache",
        "openai-bundled",
        "computer-use"
      )
    );
    const launchAgentPath = join(homedir(), "Library", "LaunchAgents", `${this.config.launchAgentLabel}.plist`);
    const legacyLaunchAgentPath = join(homedir(), "Library", "LaunchAgents", "com.jon.codexclaw.plist");

    return [
      "CodexClaw doctor",
      `Telegram token env (${this.config.telegramBotTokenEnv}): ${tokenPresent ? "present" : "missing"}`,
      `Allowed Telegram users: ${allowedUsers ? this.config.allowedTelegramUserIds.join(", ") : "missing"}`,
      `Codex binary: ${codexPresent ? this.config.codexBinary : "missing"}`,
      `macOS screencapture: ${screencapturePresent ? "present" : "missing"}`,
      `Computer-use plugin cache: ${computerUseConfigured ? "present" : "not found"}`,
      `LaunchAgent installed: ${existsSync(launchAgentPath) || existsSync(legacyLaunchAgentPath) ? "yes" : "no"}`,
      `State dir: ${this.config.stateDir}`,
      `Recording dir: ${this.config.recordingDir}`,
      `Log dir: ${logDir}`,
      "macOS permissions: check System Settings > Privacy & Security for Screen Recording, Accessibility, and Full Disk Access if computer-use or protected files fail."
    ].join("\n");
  }
}
