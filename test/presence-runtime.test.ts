import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit-log.js";
import { defaultConfig } from "../src/config.js";
import { PresenceRuntime } from "../src/presence-runtime.js";
import { SessionStore } from "../src/session-store.js";

test("creates persistent soul state and records pulses", () => {
  const dir = mkdtempSync(join(tmpdir(), "codexclaw-presence-"));
  const config = {
    ...defaultConfig(),
    stateDir: dir,
    auditDbPath: join(dir, "audit.sqlite"),
    attachmentDir: join(dir, "attachments")
  };
  const audit = new AuditLog(config.auditDbPath);
  audit.init();
  const sessions = new SessionStore(dir);
  const presence = new PresenceRuntime(config, sessions, audit);
  const pulse = presence.manualPulse();
  assert.match(pulse, /Pulse received/);
  assert.equal(existsSync(join(dir, "soul.json")), true);
  assert.match(presence.describe(), /CodexClaw/);
});

test("remembers operator chat and heartbeat preference", () => {
  const dir = mkdtempSync(join(tmpdir(), "codexclaw-presence-"));
  const config = {
    ...defaultConfig(),
    stateDir: dir,
    auditDbPath: join(dir, "audit.sqlite"),
    attachmentDir: join(dir, "attachments")
  };
  const audit = new AuditLog(config.auditDbPath);
  audit.init();
  const sessions = new SessionStore(dir);
  const presence = new PresenceRuntime(config, sessions, audit);
  presence.rememberOperatorMessage(123, "hello");
  presence.setTelegramHeartbeat(true);
  assert.equal(sessions.get().lastChatId, 123);
  assert.equal(sessions.get().heartbeatToTelegram, true);
});
