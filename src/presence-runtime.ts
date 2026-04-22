import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AuditLog } from "./audit-log.js";
import type { SessionStore } from "./session-store.js";
import type { TelegramAdapter } from "./telegram-adapter.js";
import type { CodexClawConfig } from "./types.js";
import { ensureDir } from "./util.js";

export type SoulState = {
  instanceId: string;
  name: string;
  callsign: string;
  createdAt: string;
  motto: string;
  pulseCount: number;
  lastPulseAt?: string;
  lastOperatorSeenAt?: string;
  lastOperatorMessage?: string;
  events: Array<{ ts: string; event: string; detail?: string }>;
};

export class PresenceRuntime {
  private readonly path: string;
  private state: SoulState;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly config: CodexClawConfig,
    private readonly sessions: SessionStore,
    private readonly audit: AuditLog
  ) {
    ensureDir(config.stateDir);
    this.path = join(config.stateDir, "soul.json");
    this.state = this.load();
  }

  start(telegram: TelegramAdapter): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.pulse("timer", telegram);
    }, this.config.heartbeatIntervalMs);
    this.timer.unref();
    void this.pulse("startup", telegram);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  rememberOperatorMessage(chatId: number, text: string): void {
    this.sessions.update({ lastChatId: chatId });
    this.state.lastOperatorSeenAt = new Date().toISOString();
    this.state.lastOperatorMessage = text.slice(0, 500);
    this.appendEvent("operator_message", text.slice(0, 120));
    this.save();
  }

  setTelegramHeartbeat(enabled: boolean): string {
    this.sessions.update({ heartbeatToTelegram: enabled });
    this.appendEvent(enabled ? "heartbeat_telegram_enabled" : "heartbeat_telegram_disabled");
    this.save();
    return enabled
      ? "Heartbeat is on. I will send quiet pulse check-ins to this Telegram DM."
      : "Heartbeat is off. I will keep pulsing locally, but I will not proactively message Telegram.";
  }

  describe(): string {
    const session = this.sessions.get();
    return [
      `${this.state.name} (${this.state.callsign})`,
      this.state.motto,
      "",
      `Instance: ${this.state.instanceId}`,
      `Born: ${this.state.createdAt}`,
      `Pulse count: ${this.state.pulseCount}`,
      `Last pulse: ${this.state.lastPulseAt ?? "not yet"}`,
      `Last operator seen: ${this.state.lastOperatorSeenAt ?? "not yet"}`,
      `Telegram heartbeat: ${session.heartbeatToTelegram ? "on" : "off"}`,
      `Active thread: ${session.activeThreadId ?? "(none)"}`,
      `Active cwd: ${session.activeCwd ?? "(none)"}`,
      "",
      "I am a local Codex runtime: Telegram is the voice, Codex is the hands, policy is the spine, and the audit log is the memory."
    ].join("\n");
  }

  manualPulse(): string {
    this.recordPulse("manual");
    return [
      "Pulse received.",
      `Count: ${this.state.pulseCount}`,
      `Time: ${this.state.lastPulseAt}`,
      `State: ${this.sessions.get().locked ? "locked" : "awake"}`,
      "I am listening through Telegram and acting only through Codex-mediated tools."
    ].join("\n");
  }

  private async pulse(reason: "startup" | "timer", telegram: TelegramAdapter): Promise<void> {
    this.recordPulse(reason);
    const session = this.sessions.get();
    if (!session.heartbeatToTelegram && !this.config.heartbeatTelegramDefault) return;
    if (!session.lastChatId) return;
    await telegram
      .sendMessage(
        session.lastChatId,
        `Heartbeat ${this.state.pulseCount}: awake at ${this.state.lastPulseAt}. Active thread: ${session.activeThreadId ?? "(none)"}.`
      )
      .catch(() => undefined);
  }

  private recordPulse(reason: string): void {
    this.state.pulseCount += 1;
    this.state.lastPulseAt = new Date().toISOString();
    this.appendEvent("pulse", reason);
    this.save();
    this.audit.record({
      actor: "system",
      eventType: "presence_pulse",
      payload: { count: this.state.pulseCount, reason }
    });
  }

  private appendEvent(event: string, detail?: string): void {
    this.state.events.push({ ts: new Date().toISOString(), event, detail });
    this.state.events = this.state.events.slice(-100);
  }

  private load(): SoulState {
    if (existsSync(this.path)) return JSON.parse(readFileSync(this.path, "utf8")) as SoulState;
    return {
      instanceId: crypto.randomUUID(),
      name: "CodexClaw",
      callsign: "local-hand",
      createdAt: new Date().toISOString(),
      motto: "I keep watch locally, ask before risk, and make the machine reachable without making it reckless.",
      pulseCount: 0,
      events: []
    };
  }

  private save(): void {
    writeFileSync(this.path, JSON.stringify(this.state, null, 2));
  }
}
