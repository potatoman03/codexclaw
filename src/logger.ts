import { mkdirSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

let logDir = process.env.CODEXCLAW_LOG_DIR ?? join(homedir(), "Library", "Logs", "CodexClaw");
try {
  mkdirSync(logDir, { recursive: true });
} catch {
  logDir = "/tmp/CodexClaw";
  mkdirSync(logDir, { recursive: true });
}
const logPath = join(logDir, "codexclaw.log");

function write(level: string, message: string, meta?: unknown): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    message,
    meta
  });
  appendFileSync(logPath, `${line}\n`);
  if (process.env.CODEXCLAW_STDOUT_LOGS === "1") {
    console.error(line);
  }
}

export const logger = {
  info: (message: string, meta?: unknown) => write("info", message, meta),
  warn: (message: string, meta?: unknown) => write("warn", message, meta),
  error: (message: string, meta?: unknown) => write("error", message, meta)
};

export { logPath, logDir };
