import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog, redact } from "../src/audit-log.js";

test("redacts obvious secrets", () => {
  assert.deepEqual(redact({ token: "abc", nested: { password: "pw" } }), {
    token: "[REDACTED]",
    nested: { password: "[REDACTED]" }
  });
});

test("persists audit events to sqlite", () => {
  const dir = mkdtempSync(join(tmpdir(), "codexclaw-test-"));
  const db = join(dir, "audit.sqlite");
  const audit = new AuditLog(db);
  audit.init();
  audit.record({ actor: "system", eventType: "test", payload: { ok: true } });
  assert.equal(existsSync(db), true);
});
