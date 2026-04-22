import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { ensureDir, makeId } from "./util.js";

export const DEFAULT_RECORDING_SECONDS = 15;
export const MAX_RECORDING_SECONDS = 120;

export type ScreenRecordingOptions = {
  durationSeconds: number;
  includeAudio?: boolean;
  showClicks?: boolean;
  display?: number;
  id?: string;
  outputPath?: string;
  startedAt?: number;
};

export type ScreenRecordingResult = {
  id: string;
  path: string;
  status: "completed" | "stopped" | "failed";
  startedAt: number;
  endedAt: number;
  durationSeconds: number;
  error?: string;
};

export type ActiveScreenRecording = {
  id: string;
  path: string;
  startedAt: number;
  durationSeconds: number;
  completion: Promise<ScreenRecordingResult>;
};

type InternalRecording = ActiveScreenRecording & {
  process: ChildProcess;
  stderr: string[];
  stdout: string[];
  stopRequested: boolean;
};

export class ScreenRecorderService {
  private active?: InternalRecording;
  private last?: ScreenRecordingResult;

  constructor(private readonly recordingDir: string) {}

  start(options: ScreenRecordingOptions): ActiveScreenRecording {
    if (this.active) {
      throw new Error("A screen recording is already running.");
    }
    ensureDir(this.recordingDir);
    const durationSeconds = clampRecordingDuration(options.durationSeconds);
    const startedAt = options.startedAt ?? Date.now();
    const id = options.id ?? makeId("recording");
    const path = options.outputPath ?? makeRecordingPath(this.recordingDir, startedAt, id);
    const args = buildScreencaptureArgs(path, { ...options, durationSeconds });
    const child = spawn("/usr/sbin/screencapture", args, { stdio: ["ignore", "pipe", "pipe"] });

    let settle!: (result: ScreenRecordingResult) => void;
    const completion = new Promise<ScreenRecordingResult>((resolve) => {
      settle = resolve;
    });
    const recording: InternalRecording = {
      id,
      path,
      startedAt,
      durationSeconds,
      completion,
      process: child,
      stderr: [],
      stdout: [],
      stopRequested: false
    };
    this.active = recording;

    child.stdout?.on("data", (data) => recording.stdout.push(String(data)));
    child.stderr?.on("data", (data) => recording.stderr.push(String(data)));
    child.on("error", (error) => {
      settle(this.finish(recording, "failed", error.message));
    });
    child.on("exit", (code, signal) => {
      const hasFile = existsSync(path) && statSync(path).isFile() && statSync(path).size > 0;
      if (hasFile && recording.stopRequested) {
        settle(this.finish(recording, "stopped"));
        return;
      }
      if (hasFile && code === 0) {
        settle(this.finish(recording, "completed"));
        return;
      }
      const error = cleanProcessMessage(recording.stderr.join("\n") || recording.stdout.join("\n") || `screencapture exited with code ${code ?? "null"} signal ${signal ?? "null"}`);
      settle(this.finish(recording, "failed", error));
    });

    return {
      id,
      path,
      startedAt,
      durationSeconds,
      completion
    };
  }

  async stop(): Promise<ScreenRecordingResult | undefined> {
    const recording = this.active;
    if (!recording) return undefined;
    recording.stopRequested = true;
    if (!recording.process.killed) {
      recording.process.kill("SIGINT");
      setTimeout(() => {
        if (this.active?.id === recording.id && recording.process.exitCode === null && recording.process.signalCode === null) {
          recording.process.kill("SIGTERM");
        }
      }, 2000).unref();
    }
    return recording.completion;
  }

  activeRecording(): ActiveScreenRecording | undefined {
    if (!this.active) return undefined;
    return {
      id: this.active.id,
      path: this.active.path,
      startedAt: this.active.startedAt,
      durationSeconds: this.active.durationSeconds,
      completion: this.active.completion
    };
  }

  lastRecording(): ScreenRecordingResult | undefined {
    return this.last;
  }

  describe(): string {
    const active = this.active;
    if (active) {
      const elapsed = Math.max(0, Math.round((Date.now() - active.startedAt) / 1000));
      return `Screen recording: active (${elapsed}s/${active.durationSeconds}s)`;
    }
    if (this.last) {
      return `Screen recording: idle. Last ${this.last.status}: ${basename(this.last.path)}`;
    }
    return "Screen recording: idle";
  }

  private finish(recording: InternalRecording, status: ScreenRecordingResult["status"], error?: string): ScreenRecordingResult {
    if (this.active?.id === recording.id) this.active = undefined;
    const result: ScreenRecordingResult = {
      id: recording.id,
      path: recording.path,
      status,
      startedAt: recording.startedAt,
      endedAt: Date.now(),
      durationSeconds: recording.durationSeconds,
      ...(error ? { error } : {})
    };
    this.last = result;
    return result;
  }
}

export function buildScreencaptureArgs(path: string, options: ScreenRecordingOptions): string[] {
  const durationSeconds = clampRecordingDuration(options.durationSeconds);
  const args = ["-v", `-V${durationSeconds}`, "-x"];
  if (options.display && options.display > 0) args.push(`-D${Math.round(options.display)}`);
  if (options.includeAudio) args.push("-g");
  if (options.showClicks) args.push("-k");
  args.push(path);
  return args;
}

export function makeRecordingPath(recordingDir: string, startedAt = Date.now(), id = makeId("recording")): string {
  return join(recordingDir, `${new Date(startedAt).toISOString().replace(/[:.]/g, "-")}-${id}.mov`);
}

export function clampRecordingDuration(seconds: number, max = MAX_RECORDING_SECONDS): number {
  if (!Number.isFinite(seconds)) return DEFAULT_RECORDING_SECONDS;
  return Math.max(1, Math.min(Math.round(seconds), max));
}

export function makeScreenRecordingApprovalSummary(options: ScreenRecordingOptions, outputPath: string): string {
  const durationSeconds = clampRecordingDuration(options.durationSeconds);
  return [
    "Start screen recording.",
    `Duration: ${durationSeconds}s`,
    `Audio: ${options.includeAudio ? "on" : "off"}`,
    `Clicks: ${options.showClicks ? "shown" : "not highlighted"}`,
    `Output: ${outputPath}`,
    "Reason: screen recordings can capture private chats, emails, credentials, and other sensitive content."
  ].join("\n");
}

function cleanProcessMessage(message: string): string {
  const clean = message.replace(/\s+/g, " ").trim();
  return clean || "Screen recording failed.";
}
