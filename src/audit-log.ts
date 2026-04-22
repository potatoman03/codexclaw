import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import type { AuditEvent, JsonValue } from "./types.js";
import { ensureParent, safeJson } from "./util.js";

function sqlQuote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export class AuditLog {
  constructor(private readonly dbPath: string) {}

  init(): void {
    ensureParent(this.dbPath);
    this.exec(`
      create table if not exists audit_events (
        id integer primary key autoincrement,
        created_at text not null,
        actor text not null,
        event_type text not null,
        payload_json text
      );
      create index if not exists idx_audit_events_created_at on audit_events(created_at);
    `);
  }

  record(event: AuditEvent): void {
    const payload = event.payload === undefined ? null : redact(event.payload);
    this.exec(
      `insert into audit_events(created_at, actor, event_type, payload_json) values (${sqlQuote(
        new Date().toISOString()
      )}, ${sqlQuote(event.actor)}, ${sqlQuote(event.eventType)}, ${
        payload === null ? "null" : sqlQuote(safeJson(payload))
      });`
    );
  }

  private exec(sql: string): void {
    if (!existsSync(this.dbPath)) {
      ensureParent(this.dbPath);
    }
    const result = spawnSync("sqlite3", [this.dbPath, sql], { encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(`sqlite3 failed: ${result.stderr || result.stdout}`);
    }
  }
}

export function redact(value: JsonValue): JsonValue {
  if (typeof value === "string") {
    if (/(bearer|token|secret|password|credential|authorization|bot\d+:[a-z0-9_-]+)/i.test(value)) {
      return "[REDACTED]";
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redact(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, JsonValue> = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = /(token|secret|password|credential|authorization)/i.test(key)
        ? "[REDACTED]"
        : redact(val);
    }
    return out;
  }
  return value;
}
