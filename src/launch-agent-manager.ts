import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { CodexClawConfig } from "./types.js";

const LEGACY_LABELS = ["com.jon.codexclaw"];

export class LaunchAgentManager {
  private readonly plistPath: string;
  private readonly logDir = join(homedir(), "Library", "Logs", "CodexClaw");

  constructor(private readonly config: CodexClawConfig) {
    this.plistPath = join(homedir(), "Library", "LaunchAgents", `${this.config.launchAgentLabel}.plist`);
  }

  install(): string {
    mkdirSync(join(homedir(), "Library", "LaunchAgents"), { recursive: true });
    mkdirSync(this.logDir, { recursive: true });
    this.removeLegacyAgents();
    const nodePath = process.execPath;
    const scriptPath = resolve("dist/src/index.js");
    const envEntries = [
      this.config.allowedTelegramUserIds.length > 0
        ? `    <key>CODEXCLAW_ALLOWED_TELEGRAM_USERS</key><string>${this.config.allowedTelegramUserIds.join(",")}</string>`
        : "",
      `    <key>CODEXCLAW_STATE_DIR</key><string>${this.config.stateDir}</string>`,
      `    <key>CODEXCLAW_TELEGRAM_TOKEN_ENV</key><string>${this.config.telegramBotTokenEnv}</string>`
    ]
      .filter(Boolean)
      .join("\n");

    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${this.config.launchAgentLabel}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${nodePath}</string>
    <string>${scriptPath}</string>
  </array>
  <key>WorkingDirectory</key><string>${process.cwd()}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${this.logDir}/launchagent.out.log</string>
  <key>StandardErrorPath</key><string>${this.logDir}/launchagent.err.log</string>
  <key>EnvironmentVariables</key>
  <dict>
${envEntries}
  </dict>
</dict>
</plist>
`;
    writeFileSync(this.plistPath, plist, { mode: 0o600 });
    return this.plistPath;
  }

  uninstall(): void {
    this.stop();
    if (existsSync(this.plistPath)) unlinkSync(this.plistPath);
    this.removeLegacyAgents();
  }

  start(): void {
    this.launchctl(["bootstrap", `gui/${process.getuid?.() ?? ""}`, this.plistPath]);
  }

  stop(): void {
    this.launchctl(["bootout", `gui/${process.getuid?.() ?? ""}`, this.plistPath], true);
    for (const label of this.legacyLabels()) {
      this.launchctl(["bootout", `gui/${process.getuid?.() ?? ""}`, this.plistPathForLabel(label)], true);
    }
  }

  restart(): void {
    this.stop();
    this.start();
  }

  status(): string {
    const result = spawnSync("launchctl", ["print", `gui/${process.getuid?.() ?? ""}/${this.config.launchAgentLabel}`], {
      encoding: "utf8"
    });
    if (result.status === 0) return result.stdout;
    for (const label of this.legacyLabels()) {
      const legacy = spawnSync("launchctl", ["print", `gui/${process.getuid?.() ?? ""}/${label}`], {
        encoding: "utf8"
      });
      if (legacy.status === 0) {
        return `Legacy LaunchAgent label detected (${label}). Reinstall to migrate.\n\n${legacy.stdout}`;
      }
    }
    return result.status === 0 ? result.stdout : result.stderr || "Not loaded.";
  }

  private removeLegacyAgents(): void {
    for (const label of this.legacyLabels()) {
      this.launchctl(["bootout", `gui/${process.getuid?.() ?? ""}`, this.plistPathForLabel(label)], true);
      const path = this.plistPathForLabel(label);
      if (existsSync(path)) unlinkSync(path);
    }
  }

  private legacyLabels(): string[] {
    return LEGACY_LABELS.filter((label) => label !== this.config.launchAgentLabel);
  }

  private plistPathForLabel(label: string): string {
    return join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
  }

  private launchctl(args: string[], ignoreFailure = false): void {
    const result = spawnSync("launchctl", args, { encoding: "utf8" });
    if (result.status !== 0 && !ignoreFailure) {
      throw new Error(`launchctl ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
    }
  }
}
