import type { RouteIntent } from "./types.js";
import { compactWhitespace } from "./util.js";

export class NaturalLanguageRouter {
  classify(input: string): RouteIntent {
    const text = compactWhitespace(input);
    const lower = text.toLowerCase();

    if (/^\/(status|health)$/.test(lower)) {
      return { kind: "status", text };
    }
    if (/^\/?stop$|^\/?cancel$|stop this|cancel this|interrupt/.test(lower)) {
      return { kind: "stop", text };
    }
    if (/^\/?lock$|lock yourself|disable remote|pause remote/.test(lower)) {
      return { kind: "lock", text };
    }
    if (/^\/(heartbeat|heart beat)\s+(on|enable|start)$/.test(lower)) {
      return { kind: "presence", text, action: "heartbeat_on" };
    }
    if (/^\/(heartbeat|heart beat)\s+(off|disable|stop)$/.test(lower)) {
      return { kind: "presence", text, action: "heartbeat_off" };
    }
    if (/^\/(pulse|heartbeat|checkin|check-in)$/.test(lower)) {
      return { kind: "presence", text, action: "pulse" };
    }
    if (/^\/(whoami|soul|identity)$/.test(lower)) {
      return { kind: "presence", text, action: "describe" };
    }
    if (/^\/(?:record|screenrecord|screen-record)(?:\s+(.+))?$/.test(lower)) {
      const rest = lower.match(/^\/(?:record|screenrecord|screen-record)(?:\s+(.+))?$/)?.[1] ?? "";
      if (/\b(stop|cancel|end)\b/.test(rest)) return { kind: "screen_recording", text, action: "stop" };
      if (/\b(status|state)\b/.test(rest)) return { kind: "screen_recording", text, action: "status" };
      if (/\b(play|playback|send|last)\b/.test(rest)) return { kind: "screen_recording", text, action: "playback" };
      return { kind: "screen_recording", text, action: "start", durationSeconds: parseRecordingDurationSeconds(text) };
    }
    if (/^\/(?:playback|recording)$/.test(lower)) {
      return { kind: "screen_recording", text, action: "playback" };
    }

    const newThread = lower.match(/(?:start|create|open)\s+(?:a\s+)?new\s+(?:codex\s+)?thread(?:\s+(?:about|for|on))?\s*(.*)$/);
    if (newThread) {
      return { kind: "new_thread", text, topic: newThread[1]?.trim() || "Telegram task" };
    }

    const switchThread = lower.match(/(?:switch|go|resume|continue|open)\s+(?:to\s+)?(?:the\s+)?(.+?)\s+(?:thread|conversation|codex thread)$/);
    if (switchThread) {
      return { kind: "switch_thread", text, query: switchThread[1]?.trim() || text };
    }

    if (/\b(stop|cancel|end)\b.*\b(screen\s*record(?:ing)?|recording)\b/.test(lower)) {
      return { kind: "screen_recording", text, action: "stop" };
    }
    if (/\b(recording|screen\s*record(?:ing)?)\b.*\b(status|state|running|active)\b/.test(lower)) {
      return { kind: "screen_recording", text, action: "status" };
    }
    if (/\b(play\s*back|playback|send|show|replay)\b.*\b(last\s+)?(screen\s*)?record(?:ing)?\b/.test(lower)) {
      return { kind: "screen_recording", text, action: "playback" };
    }
    if (/\b(record|capture)\b.*\b(screen|display|desktop)\b|\bscreen\s*record(?:ing)?\b/.test(lower)) {
      return { kind: "screen_recording", text, action: "start", durationSeconds: parseRecordingDurationSeconds(text) };
    }

    if (/\b(use|control|look at|click|open|screenshot|screen|computer|browser|chrome|safari)\b/.test(lower)) {
      return { kind: "computer", text };
    }
    if (/\b(find|read|summari[sz]e|send|attach|download|file|folder|directory|pdf|docx|xlsx|downloads|desktop|documents)\b/.test(lower)) {
      return { kind: "file", text };
    }
    if (/\b(search the web|web search|plugin|mcp|skill|app list|tools?|browser)\b/.test(lower)) {
      return { kind: "capability", text };
    }

    return { kind: "continue", text };
  }
}

export function parseRecordingDurationSeconds(text: string, fallback = 15, max = 120): number {
  const lower = text.toLowerCase();
  const explicit = lower.match(/\b(\d{1,4})\s*(seconds?|secs?|sec|s|minutes?|mins?|min|m)\b/);
  if (explicit) {
    const value = Number(explicit[1]);
    const unit = explicit[2];
    const seconds = /^m/.test(unit) ? value * 60 : value;
    return clampDuration(seconds, max);
  }
  const slashNumber = lower.match(/^\/(?:record|screenrecord|screen-record)\s+(\d{1,4})$/);
  if (slashNumber) return clampDuration(Number(slashNumber[1]), max);
  if (/\b(short|quick|brief)\b/.test(lower)) return 10;
  if (/\bminute\b/.test(lower)) return 60;
  return fallback;
}

function clampDuration(seconds: number, max: number): number {
  if (!Number.isFinite(seconds)) return 15;
  return Math.max(1, Math.min(Math.round(seconds), max));
}
