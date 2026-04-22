import type { AuditLog } from "./audit-log.js";
import { ApprovalBroker } from "./approval-broker.js";
import { ArtifactRelay, collectArtifactReferences } from "./artifact-relay.js";
import type { CodexAppServerClient, CodexTurnInput } from "./codex-app-server-client.js";
import { CompletedTelegramMessage } from "./completed-telegram-message.js";
import { prepareUploadedDocument } from "./document-processor.js";
import { logger } from "./logger.js";
import { MacAccessPolicy } from "./mac-access-policy.js";
import { NaturalLanguageRouter } from "./natural-language-router.js";
import { PresenceRuntime } from "./presence-runtime.js";
import {
  DEFAULT_RECORDING_SECONDS,
  ScreenRecorderService,
  clampRecordingDuration,
  makeRecordingPath,
  makeScreenRecordingApprovalSummary,
  type ScreenRecordingOptions,
  type ScreenRecordingResult
} from "./screen-recorder.js";
import type { SessionStore } from "./session-store.js";
import type { TelegramAdapter } from "./telegram-adapter.js";
import type { CodexClawConfig, JsonRpcNotification, PendingApproval, RouteIntent, TelegramInboundMessage } from "./types.js";
import { buildRemotePrompt } from "./prompt-library.js";
import { ThreadRouter } from "./thread-router.js";
import { compactWhitespace, makeId } from "./util.js";
import { extname } from "node:path";

type RuntimeApproval = {
  approval: PendingApproval;
  approve(): Promise<string | undefined>;
  deny(): Promise<string | undefined>;
};

type ScreenRecordingIntent = Extract<RouteIntent, { kind: "screen_recording" }>;

export class CodexClawDaemon {
  private readonly nl = new NaturalLanguageRouter();
  private readonly policy: MacAccessPolicy;
  private readonly approvalBroker: ApprovalBroker;
  private readonly threadRouter: ThreadRouter;
  private readonly artifactRelay: ArtifactRelay;
  private readonly presence: PresenceRuntime;
  private readonly screenRecorder: ScreenRecorderService;
  private readonly runtimeApprovals = new Map<string, RuntimeApproval>();
  private activeChatId?: number;
  private assistantBuffers = new Map<string, { message: CompletedTelegramMessage; flushTimer?: NodeJS.Timeout; turnId?: string }>();
  private sentAssistantTexts = new Map<string, Set<string>>();
  private turnArtifacts = new Map<string, string[]>();
  private turnArtifactLimits = new Map<string, number>();
  private turnProgress = new Map<string, { seen: Set<string>; sent: number; lastAt: number }>();
  private activeTurn?: { threadId: string; turnId: string };

  constructor(
    private readonly config: CodexClawConfig,
    private readonly codex: CodexAppServerClient,
    private readonly telegram: TelegramAdapter,
    private readonly sessions: SessionStore,
    private readonly audit: AuditLog
  ) {
    this.policy = new MacAccessPolicy(config);
    this.approvalBroker = new ApprovalBroker(this.policy, codex);
    this.threadRouter = new ThreadRouter(codex, sessions);
    this.artifactRelay = new ArtifactRelay(telegram, config.attachmentDir);
    this.presence = new PresenceRuntime(config, sessions, audit);
    this.screenRecorder = new ScreenRecorderService(config.recordingDir);
    this.wireCodexEvents();
  }

  async start(): Promise<void> {
    this.audit.init();
    await this.codex.start();
    this.presence.start(this.telegram);
    await this.telegram.start();
  }

  async handleTelegramMessage(message: TelegramInboundMessage): Promise<void> {
    this.activeChatId = message.chatId;
    if (message.text) this.presence.rememberOperatorMessage(message.chatId, message.text);
    this.audit.record({
      actor: "telegram",
      eventType: "message",
      payload: { userId: message.userId, text: message.text ?? "", hasDocument: Boolean(message.document), hasPhoto: Boolean(message.photo) }
    });

    if (this.sessions.get().locked && !/^\/?(status|stop|cancel)$/i.test(message.text ?? "")) {
      await this.telegram.sendMessage(message.chatId, "CodexClaw is locked. Restart locally or clear the lock state to re-enable remote control.");
      return;
    }

    if (message.document || message.photo) {
      const file = message.document ?? message.photo;
      if (file) {
        const path = await this.telegram.downloadFile(file);
        const threadId = await this.threadRouter.ensureThread(this.sessions.get().activeCwd);
        const userText = message.text?.trim();
        const preparedDocument = await prepareUploadedDocument(path, userText, this.config.attachmentDir, file.mimeType);
        if (preparedDocument) {
          for (const progress of preparedDocument.progressMessages) {
            await this.telegram.sendMessage(message.chatId, progress);
          }
          await this.startCodexTurn(threadId, buildRemotePrompt("file", preparedDocument.promptText), this.sessions.get().activeCwd, userText ?? "", preparedDocument.attachments);
          return;
        }
        const attachments: CodexTurnInput[] = isImageAttachment(path, file.mimeType)
          ? [{ type: "localImage", path }]
          : [];
        const promptText = [
          userText || "Please inspect this upload and respond.",
          `Uploaded local file: ${path}`,
          attachments.length ? "The upload is attached as a local image input." : "Use the file path if inspection is needed."
        ].join("\n\n");
        await this.startCodexTurn(threadId, buildRemotePrompt("file", promptText), this.sessions.get().activeCwd, userText ?? "", attachments);
      }
      return;
    }

    const text = message.text?.trim();
    if (!text) return;
    const intent = this.nl.classify(text);

    if (intent.kind === "status") {
      await this.telegram.sendMessage(message.chatId, `${await this.threadRouter.status()}\n${this.screenRecorder.describe()}\n\n${this.presence.describe()}`);
      return;
    }
    if (intent.kind === "presence") {
      if (intent.action === "heartbeat_on") {
        await this.telegram.sendMessage(message.chatId, this.presence.setTelegramHeartbeat(true));
      } else if (intent.action === "heartbeat_off") {
        await this.telegram.sendMessage(message.chatId, this.presence.setTelegramHeartbeat(false));
      } else if (intent.action === "pulse") {
        await this.telegram.sendMessage(message.chatId, this.presence.manualPulse());
      } else {
        await this.telegram.sendMessage(message.chatId, this.presence.describe());
      }
      return;
    }
    if (intent.kind === "lock") {
      this.sessions.update({ locked: true });
      this.cancelRuntimeApprovals();
      await this.screenRecorder.stop().catch((error) => logger.warn("screen recording stop failed", String(error)));
      await this.telegram.sendMessage(message.chatId, "CodexClaw is now locked.");
      return;
    }
    if (intent.kind === "stop") {
      await this.stopActiveTask(message.chatId);
      return;
    }
    if (intent.kind === "screen_recording") {
      await this.handleScreenRecordingIntent(message.chatId, intent);
      return;
    }

    const safety = this.policy.evaluateNaturalLanguage(text);
    if (!safety.allow) {
      await this.telegram.sendMessage(message.chatId, `Blocked: ${safety.reason}`);
      return;
    }

    try {
      const routed = await this.threadRouter.route(intent);
      const prompt = buildRemotePrompt(intent.kind, text);
      await this.startCodexTurn(routed.threadId, prompt, this.sessions.get().activeCwd, text);
    } catch (error) {
      const messageText = error instanceof Error ? error.message : String(error);
      if (/thread not found/i.test(messageText)) {
        const recovered = await this.threadRouter.recoverWithNewThread(messageText);
        const prompt = buildRemotePrompt(intent.kind, text);
        await this.startCodexTurn(recovered.threadId, prompt, this.sessions.get().activeCwd, text);
        return;
      }
      logger.error("turn start failed", { error: messageText });
      await this.telegram.sendMessage(message.chatId, `Blocked: Codex turn failed to start.\n${messageText}`);
    }
  }

  async handleApprovalAction(actionPayload: string, _userId: number, chatId: number): Promise<void> {
    const [actionRaw, approvalId] = actionPayload.split(":");
    const action = actionRaw as "approve" | "deny" | "stop" | "lock";
    if (action === "lock") {
      this.sessions.update({ locked: true });
      this.cancelRuntimeApprovals();
      await this.screenRecorder.stop().catch((error) => logger.warn("screen recording stop failed", String(error)));
      await this.telegram.sendMessage(chatId, "Locked remote control.");
      return;
    }
    if (action === "stop") {
      await this.stopActiveTask(chatId);
      return;
    }
    const runtimeApproval = await this.resolveRuntimeApproval(action, approvalId);
    if (runtimeApproval.handled) {
      if (runtimeApproval.message) await this.telegram.sendMessage(chatId, runtimeApproval.message);
      return;
    }
    const approval = this.approvalBroker.resolve(action, approvalId);
    await this.telegram.sendMessage(chatId, approval ? `${action === "approve" ? "Approved" : "Denied"}: ${approval.summary}` : "Approval request was not found or already resolved.");
  }

  private wireCodexEvents(): void {
    this.codex.on("notification", async (notification: JsonRpcNotification) => {
      const params = (notification.params ?? {}) as Record<string, unknown>;
      if (notification.method === "item/agentMessage/delta") {
        this.bufferAssistantDelta(String(params.itemId ?? params.turnId ?? params.threadId ?? "unknown"), String(params.delta ?? ""), extractTurnId(params));
        return;
      }
      if (notification.method === "turn/plan/updated") {
        await this.sendPlanProgress(params);
        return;
      }
      if (notification.method === "item/started") {
        await this.sendItemStartedProgress(params);
        return;
      }
      if (notification.method === "item/mcpToolCall/progress") {
        await this.sendMcpProgress(params);
        return;
      }
      if (notification.method === "item/completed") {
        this.collectArtifactsFromNotification(params);
        await this.sendCompletedAssistantItem(params);
        return;
      }
      if (notification.method === "turn/completed") {
        this.collectArtifactsFromNotification(params);
        const completedTurnId = extractTurnId(params);
        if (isInterruptedTurn(params)) {
          this.clearPendingTurnOutput(completedTurnId);
          if (completedTurnId && this.activeTurn?.turnId === completedTurnId) this.activeTurn = undefined;
          return;
        }
        await this.flushBufferedAssistantMessages();
        await this.relayFinalArtifacts(params);
        if (completedTurnId && this.activeTurn?.turnId === completedTurnId) this.activeTurn = undefined;
        return;
      }
      if (notification.method === "error" && this.activeChatId) {
        await this.telegram.sendMessage(this.activeChatId, `Codex error: ${JSON.stringify(params)}`);
      }
    });

    this.codex.on("serverRequest", async (request) => {
      this.audit.record({ actor: "codex", eventType: "server_request", payload: { method: request.method } });
      await this.approvalBroker.handleServerRequest(request);
    });

    this.approvalBroker.on("approvalRequired", async (approval) => {
      if (this.activeChatId) {
        await this.telegram.sendApproval(this.activeChatId, approval);
        this.collectArtifactsFromNotification(approval.params);
      }
      this.audit.record({ actor: "system", eventType: "approval_required", payload: { method: approval.method, risk: approval.risk } });
    });

    this.approvalBroker.on("autoApproved", (payload) => {
      this.audit.record({ actor: "system", eventType: "auto_approved", payload: payload as any });
    });
  }

  private bufferAssistantDelta(key: string, delta: string, turnId?: string): void {
    if (!this.activeChatId) return;
    const buffer =
      this.assistantBuffers.get(key) ??
      { message: new CompletedTelegramMessage(this.telegram, this.activeChatId), turnId };
    buffer.turnId = buffer.turnId ?? turnId;
    buffer.message.append(delta);
    this.scheduleAssistantFlush(key, buffer);
    this.assistantBuffers.set(key, buffer);
  }

  private async sendCompletedAssistantItem(params: Record<string, unknown>): Promise<void> {
    if (!this.activeChatId) return;
    const item = params.item as { id?: unknown; type?: unknown; text?: unknown; phase?: unknown } | undefined;
    if (item?.type !== "agentMessage") return;
    const key = String(item.id ?? params.turnId ?? params.threadId ?? "unknown");
    const buffer =
      this.assistantBuffers.get(key) ??
      { message: new CompletedTelegramMessage(this.telegram, this.activeChatId), turnId: extractTurnId(params) };
    this.clearAssistantFlush(buffer);
    await this.sendAssistantText(buffer, String(item.text ?? ""));
    this.assistantBuffers.delete(key);
  }

  private async flushBufferedAssistantMessages(): Promise<void> {
    for (const [key, buffer] of this.assistantBuffers) {
      this.clearAssistantFlush(buffer);
      await this.sendAssistantText(buffer);
      this.assistantBuffers.delete(key);
    }
  }

  private async sendAssistantText(buffer: { message: CompletedTelegramMessage; turnId?: string }, text = buffer.message.currentText()): Promise<void> {
    const key = buffer.turnId ?? this.activeTurn?.turnId ?? "unknown";
    if (!markAssistantTextForTurn(this.sentAssistantTexts, key, text)) return;
    await buffer.message.send(text);
  }

  private async sendPlanProgress(params: Record<string, unknown>): Promise<void> {
    const turnId = extractTurnId(params);
    const plan = Array.isArray(params.plan) ? params.plan : [];
    const current = plan.find((step) => {
      return step && typeof step === "object" && (step as { status?: unknown }).status === "inProgress";
    }) as { step?: unknown } | undefined;
    if (!turnId || typeof current?.step !== "string") return;
    await this.sendStepLog(turnId, naturalizePlanStep(current.step, "in_progress"));
  }

  private async sendItemStartedProgress(params: Record<string, unknown>): Promise<void> {
    const turnId = extractTurnId(params);
    const item = params.item as Record<string, unknown> | undefined;
    if (!turnId || !item) return;
    const message = naturalizeStartedItem(item);
    if (message) await this.sendStepLog(turnId, message);
  }

  private async sendMcpProgress(params: Record<string, unknown>): Promise<void> {
    const turnId = extractTurnId(params);
    if (!turnId || typeof params.message !== "string") return;
    const message = naturalizeMcpProgress(params.message);
    if (message) await this.sendStepLog(turnId, message);
  }

  private async sendStepLog(turnId: string, message: string): Promise<void> {
    if (!this.activeChatId) return;
    const clean = compactWhitespace(message);
    if (!clean) return;
    const progress = this.turnProgress.get(turnId) ?? { seen: new Set<string>(), sent: 0, lastAt: 0 };
    if (progress.seen.has(clean) || progress.sent >= 8) return;
    const now = Date.now();
    if (progress.sent > 0 && now - progress.lastAt < 1800) return;
    progress.seen.add(clean);
    progress.sent += 1;
    progress.lastAt = now;
    this.turnProgress.set(turnId, progress);
    await this.telegram.sendMessage(this.activeChatId, `Step: ${clean}`);
  }

  private scheduleAssistantFlush(key: string, buffer: { message: CompletedTelegramMessage; flushTimer?: NodeJS.Timeout; turnId?: string }): void {
    this.clearAssistantFlush(buffer);
    buffer.flushTimer = setTimeout(() => {
      void (async () => {
        const current = this.assistantBuffers.get(key);
        if (!current) return;
        this.clearAssistantFlush(current);
        await this.sendAssistantText(current);
        this.assistantBuffers.delete(key);
      })().catch((error) => logger.error("assistant message flush failed", { error: String(error) }));
    }, 1200);
    buffer.flushTimer.unref();
  }

  private clearAssistantFlush(buffer: { flushTimer?: NodeJS.Timeout }): void {
    if (!buffer.flushTimer) return;
    clearTimeout(buffer.flushTimer);
    buffer.flushTimer = undefined;
  }

  private async stopActiveTask(chatId: number): Promise<void> {
    const activeTurn = this.activeTurn;
    this.clearPendingTurnOutput();
    const canceledApprovals = this.approvalBroker.cancelAll();
    const canceledRuntimeApprovals = this.cancelRuntimeApprovals();
    const stoppingRecording = Boolean(this.screenRecorder.activeRecording());
    void this.screenRecorder.stop().catch((error) => logger.warn("screen recording stop failed", String(error)));
    this.activeTurn = undefined;
    if (activeTurn) {
      await this.codex.interrupt(activeTurn.threadId, activeTurn.turnId).catch((error) => logger.warn("interrupt failed", String(error)));
    }
    const details = [
      "Stopped current task.",
      canceledApprovals || canceledRuntimeApprovals ? "Cleared pending approvals." : undefined,
      stoppingRecording ? "Stopping screen recording." : undefined
    ].filter(Boolean);
    await this.telegram.sendMessage(chatId, details.join(" "));
  }

  private async handleScreenRecordingIntent(chatId: number, intent: ScreenRecordingIntent): Promise<void> {
    if (intent.action === "status") {
      await this.telegram.sendMessage(chatId, this.screenRecorder.describe());
      return;
    }
    if (intent.action === "playback") {
      await this.sendLastScreenRecording(chatId);
      return;
    }
    if (intent.action === "stop") {
      if (!this.screenRecorder.activeRecording()) {
        await this.telegram.sendMessage(chatId, "No screen recording is running.");
        return;
      }
      void this.screenRecorder.stop().catch((error) => logger.warn("screen recording stop failed", String(error)));
      await this.telegram.sendMessage(chatId, "Stopping screen recording. I’ll send the video when macOS finishes writing it.");
      return;
    }

    await this.requestScreenRecordingApproval(chatId, intent.durationSeconds ?? DEFAULT_RECORDING_SECONDS);
  }

  private async requestScreenRecordingApproval(chatId: number, requestedDurationSeconds: number): Promise<void> {
    if (this.screenRecorder.activeRecording()) {
      await this.telegram.sendMessage(chatId, this.screenRecorder.describe());
      return;
    }
    const durationSeconds = clampRecordingDuration(requestedDurationSeconds);
    const id = makeId("recording");
    const startedAt = Date.now();
    const outputPath = makeRecordingPath(this.config.recordingDir, startedAt, id);
    const options: ScreenRecordingOptions = {
      id,
      startedAt,
      outputPath,
      durationSeconds,
      includeAudio: false,
      showClicks: true
    };
    const approval = this.queueRuntimeApproval({
      method: "runtime/screenRecording/start",
      risk: "Screen recording can capture private on-screen content.",
      summary: makeScreenRecordingApprovalSummary(options, outputPath),
      params: {
        durationSeconds,
        includeAudio: false,
        showClicks: true,
        outputPath
      },
      approve: async () => this.startApprovedScreenRecording(chatId, options),
      deny: async () => "Denied screen recording."
    });
    this.audit.record({ actor: "system", eventType: "screen_recording_approval_requested", payload: { approvalId: approval.id, durationSeconds, outputPath } });
    await this.telegram.sendApproval(chatId, approval);
  }

  private async startApprovedScreenRecording(chatId: number, options: ScreenRecordingOptions): Promise<string> {
    let recording;
    try {
      recording = this.screenRecorder.start(options);
    } catch (error) {
      return `Screen recording could not start: ${error instanceof Error ? error.message : String(error)}`;
    }
    this.audit.record({
      actor: "system",
      eventType: "screen_recording_started",
      payload: { id: recording.id, path: recording.path, durationSeconds: recording.durationSeconds }
    });
    void recording.completion
      .then((result) => this.handleScreenRecordingFinished(chatId, result))
      .catch((error) => logger.warn("screen recording completion failed", String(error)));
    return `Screen recording started for ${recording.durationSeconds}s. Use /stop to end it early.`;
  }

  private async handleScreenRecordingFinished(chatId: number, result: ScreenRecordingResult): Promise<void> {
    this.audit.record({
      actor: "system",
      eventType: `screen_recording_${result.status}`,
      payload: { id: result.id, path: result.path, durationSeconds: result.durationSeconds, error: result.error ?? null }
    });
    if (result.status === "failed") {
      await this.telegram.sendMessage(chatId, `Screen recording failed: ${result.error ?? "unknown error"}`);
      return;
    }
    await this.telegram.sendDocument(chatId, result.path, `${result.status === "stopped" ? "Stopped" : "Finished"} screen recording.`);
  }

  private async sendLastScreenRecording(chatId: number): Promise<void> {
    const last = this.screenRecorder.lastRecording();
    if (!last) {
      await this.telegram.sendMessage(chatId, "No screen recording is available yet.");
      return;
    }
    if (last.status === "failed") {
      await this.telegram.sendMessage(chatId, `The last screen recording failed: ${last.error ?? "unknown error"}`);
      return;
    }
    await this.telegram.sendDocument(chatId, last.path, "Last screen recording.");
    this.audit.record({ actor: "system", eventType: "screen_recording_playback_sent", payload: { id: last.id, path: last.path } });
  }

  private queueRuntimeApproval(input: {
    method: string;
    risk: string;
    summary: string;
    params: Record<string, unknown>;
    approve(): Promise<string | undefined>;
    deny(): Promise<string | undefined>;
  }): PendingApproval {
    const approval: PendingApproval = {
      id: makeId("approval"),
      serverRequestId: makeId("runtime"),
      method: input.method,
      risk: input.risk,
      summary: input.summary,
      params: input.params,
      createdAt: Date.now()
    };
    this.runtimeApprovals.set(approval.id, {
      approval,
      approve: input.approve,
      deny: input.deny
    });
    return approval;
  }

  private async resolveRuntimeApproval(action: "approve" | "deny", approvalId: string): Promise<{ handled: boolean; message?: string }> {
    const pending = this.runtimeApprovals.get(approvalId);
    if (!pending) return { handled: false };
    this.runtimeApprovals.delete(approvalId);
    const message = action === "approve" ? await pending.approve() : await pending.deny();
    this.audit.record({ actor: "system", eventType: "runtime_approval_resolved", payload: { method: pending.approval.method, action } });
    return { handled: true, message };
  }

  private cancelRuntimeApprovals(): number {
    const count = this.runtimeApprovals.size;
    this.runtimeApprovals.clear();
    return count;
  }

  private clearPendingTurnOutput(turnId?: string): void {
    for (const buffer of this.assistantBuffers.values()) this.clearAssistantFlush(buffer);
    this.assistantBuffers.clear();
    if (turnId) {
      this.turnArtifacts.delete(turnId);
      this.turnArtifactLimits.delete(turnId);
      this.turnProgress.delete(turnId);
      this.sentAssistantTexts.delete(turnId);
      this.turnArtifacts.delete("unknown");
      return;
    }
    this.turnArtifacts.clear();
    this.turnArtifactLimits.clear();
    this.turnProgress.clear();
    this.sentAssistantTexts.clear();
  }

  private async startCodexTurn(threadId: string, prompt: string, cwd: string | undefined, userText: string, attachments: CodexTurnInput[] = []): Promise<void> {
    const response = await this.codex.startTurn(threadId, prompt, cwd, attachments);
    const turnId = extractTurnId(response);
    if (turnId) {
      this.activeTurn = { threadId, turnId };
      this.turnArtifactLimits.set(turnId, artifactLimitForRequest(userText));
    }
  }

  private collectArtifactsFromNotification(params: Record<string, unknown>): void {
    const refs = collectArtifactReferences(params);
    if (!refs.length) return;
    const turnId = extractTurnId(params);
    const key = turnId ?? "unknown";
    this.turnArtifacts.set(key, [...(this.turnArtifacts.get(key) ?? []), ...refs]);
  }

  private async relayFinalArtifacts(params: Record<string, unknown>): Promise<void> {
    if (!this.activeChatId) return;
    const turnId = extractTurnId(params);
    if (!turnId) return;
    const refs = [...(this.turnArtifacts.get("unknown") ?? []), ...(this.turnArtifacts.get(turnId) ?? [])];
    if (!refs.length) return;
    const limit = this.turnArtifactLimits.get(turnId) ?? 1;
    await this.artifactRelay.relayReferences(this.activeChatId, refs, undefined, limit).catch((error) => {
      logger.warn("artifact relay failed", String(error));
    });
    this.turnArtifacts.delete("unknown");
    this.turnArtifacts.delete(turnId);
    this.turnArtifactLimits.delete(turnId);
    this.turnProgress.delete(turnId);
    this.sentAssistantTexts.delete(turnId);
  }
}

const IMAGE_UPLOAD_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

function isImageAttachment(path: string, mimeType?: string): boolean {
  if (mimeType?.startsWith("image/")) return true;
  return IMAGE_UPLOAD_EXTS.has(extname(path).toLowerCase());
}

function extractTurnId(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.turnId === "string") return record.turnId;
  const turn = record.turn;
  if (turn && typeof turn === "object" && typeof (turn as { id?: unknown }).id === "string") return (turn as { id: string }).id;
  return undefined;
}

function isInterruptedTurn(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const turn = (value as Record<string, unknown>).turn;
  return Boolean(turn && typeof turn === "object" && (turn as { status?: unknown }).status === "interrupted");
}

function artifactLimitForRequest(text: string): number {
  const lower = text.toLowerCase();
  if (/\b(all|every|each)\b.*\b(screenshot|image|photo|artifact)s?\b/.test(lower)) return 5;
  if (/\b(screenshot|image|photo|artifact)s?\b.*\b(all|every|each)\b/.test(lower)) return 5;
  return 1;
}

export function normalizeAssistantText(text: string): string {
  return compactWhitespace(text).toLowerCase();
}

export function markAssistantTextForTurn(sent: Map<string, Set<string>>, turnKey: string, text: string): boolean {
  const normalized = normalizeAssistantText(text);
  if (!normalized) return false;
  const seen = sent.get(turnKey) ?? new Set<string>();
  if (seen.has(normalized)) return false;
  seen.add(normalized);
  sent.set(turnKey, seen);
  return true;
}

export function naturalizeStartedItem(item: Record<string, unknown>): string | null {
  const type = String(item.type ?? "");
  if (type === "commandExecution") return naturalizeCommandStart(String(item.command ?? ""));
  if (type === "webSearch") return "Searching the web.";
  if (type === "imageView") return "Inspecting the screenshot.";
  if (type === "imageGeneration") return "Generating the image.";
  if (type === "mcpToolCall") return naturalizeToolName(String(item.tool ?? ""), String(item.server ?? ""));
  if (type === "dynamicToolCall") return naturalizeToolName(String(item.tool ?? ""), "");
  return null;
}

export function naturalizeMcpProgress(message: string): string | null {
  const clean = compactWhitespace(message);
  if (!clean || clean.length > 180) return null;
  if (/^[{[]/.test(clean)) return null;
  if (/\/(?:Users|Volumes|private|var|tmp)\//.test(clean)) return null;
  return clean;
}

function naturalizeToolName(tool: string, server: string): string {
  const combined = `${server} ${tool}`.toLowerCase();
  if (/computer|browser|screen|screenshot|click|type|mouse|keyboard/.test(combined)) return "Using computer-use.";
  if (/web|search|browser/.test(combined)) return "Searching the web.";
  const label = compactWhitespace(tool || server || "tool");
  return label === "tool" ? "Using a Codex tool." : `Using ${label}.`;
}

function truncate(text: string, max: number): string {
  const clean = text.trim();
  return clean.length <= max ? clean : `${clean.slice(0, max)}...`;
}

export function startMessageForIntent(kind: string): string {
  if (kind === "computer") return "I’m on it. I’ll use the local computer tools if they’re available and report back in plain language.";
  if (kind === "file") return "I’m on it. I’ll look through the relevant local files and keep this readable.";
  if (kind === "capability") return "I’m on it. I’ll use the right Codex tools and summarize what matters.";
  return "I’m on it.";
}

export function naturalizeRoutingMessage(message: string): string {
  if (/started a new codex thread/i.test(message)) return "I started a fresh working thread for this.";
  if (/switched to thread/i.test(message)) return "I switched to the matching working thread.";
  if (/no matching thread/i.test(message)) return "I couldn’t find the old thread, so I started a fresh one.";
  if (/recovered:/i.test(message)) return "I found a stale thread reference and recovered by starting a fresh one.";
  return message;
}

export function naturalizeThreadStatus(status: unknown): string | null {
  if (!status || typeof status !== "object") return null;
  const type = String((status as { type?: unknown }).type ?? "");
  if (type === "active") return "I’m working on it now.";
  if (type === "idle") return null;
  if (type === "systemError") return "Something went wrong inside the Codex thread.";
  return null;
}

export function naturalizePlanStep(step: string, status: string): string {
  const clean = compactWhitespace(step);
  if (!clean) return "";
  const prefix = status === "completed" ? "Done" : status === "in_progress" ? "Now" : "Next";
  return `${prefix}: ${clean}`;
}

export function naturalizeCommandStart(command: string): string | null {
  const lower = command.toLowerCase();
  if (/\.codexclaw|soul\.json/.test(lower)) return "I’m checking my local CodexClaw state.";
  if (/\bgit\b/.test(lower)) return "I’m checking the repo state.";
  if (/\bnpm\s+(test|run test)\b|\bpnpm\s+test\b|\bcargo\s+test\b/.test(lower)) return "I’m running the tests.";
  if (/\bnpm\s+run\s+build\b|\btsc\b|\bcargo\s+build\b/.test(lower)) return "I’m building the project.";
  if (/\bscreencapture\b/.test(lower)) return "I’m taking a screenshot.";
  if (/\b(ls|find|rg|cat|sed|tail|head|sqlite3)\b/.test(lower)) return "I’m checking local state.";
  return "I’m using the local shell for a quick check.";
}
