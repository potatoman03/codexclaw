import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { randomInt } from "node:crypto";
import type { CodexClawConfig, JsonRpcMessage, JsonRpcNotification, JsonRpcRequest, JsonRpcResponse } from "./types.js";
import { logger } from "./logger.js";
import { sleep } from "./util.js";

declare const WebSocket: {
  new (url: string): WebSocketLike;
  OPEN: number;
};

type WebSocketLike = {
  readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: "open" | "message" | "close" | "error", listener: (event: any) => void): void;
};

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
};

export type CodexTurnInput =
  | { type: "text"; text: string; text_elements: [] }
  | { type: "localImage"; path: string };

export class CodexAppServerClient extends EventEmitter {
  private process?: ChildProcess;
  private socket?: WebSocketLike;
  private nextId = 1;
  private pending = new Map<string | number, PendingRequest>();
  private readonly port: number;

  constructor(private readonly config: CodexClawConfig) {
    super();
    this.port = config.appServerPort ?? randomInt(46000, 55000);
  }

  async start(): Promise<void> {
    if (!existsSync(this.config.codexBinary)) {
      throw new Error(`Codex binary not found: ${this.config.codexBinary}`);
    }
    const url = `ws://127.0.0.1:${this.port}`;
    const child = spawn(this.config.codexBinary, ["app-server", "--listen", url], {
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env
    });
    this.process = child;
    child.stdout?.on("data", (data) => logger.info("codex stdout", { data: String(data) }));
    child.stderr?.on("data", (data) => logger.info("codex stderr", { data: String(data) }));
    child.on("exit", (code, signal) => {
      logger.warn("codex app-server exited", { code, signal });
      this.emit("exit", { code, signal });
    });
    await this.connect(url);
    await this.request("initialize", {
      clientInfo: { name: "codexclaw", version: "0.1.0" },
      capabilities: {
        experimentalApi: true,
        optOutNotificationMethods: []
      }
    });
  }

  async stop(): Promise<void> {
    this.socket?.close();
    this.process?.kill();
    this.process = undefined;
  }

  request<T = unknown>(method: string, params?: unknown, timeoutMs = 120_000): Promise<T> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Codex app-server websocket is not connected."));
    }
    const id = this.nextId++;
    const message: JsonRpcRequest = { jsonrpc: "2.0", id, method, params };
    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex request timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timeout
      });
      this.socket?.send(JSON.stringify(message));
    });
  }

  respond(id: string | number, result: unknown): void {
    this.socket?.send(JSON.stringify({ jsonrpc: "2.0", id, result }));
  }

  respondError(id: string | number, message: string, code = -32000): void {
    this.socket?.send(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }));
  }

  async listThreads(query?: string): Promise<any> {
    return this.request("thread/list", {
      limit: 20,
      sortKey: "updated_at",
      searchTerm: query || null,
      archived: false
    });
  }

  async startThread(cwd?: string | null, developerInstructions?: string): Promise<any> {
    return this.request("thread/start", {
      cwd: cwd ?? null,
      model: this.config.model,
      approvalPolicy: "on-request",
      sandbox: "workspace-write",
      developerInstructions: developerInstructions ?? null,
      experimentalRawEvents: false,
      persistExtendedHistory: true
    });
  }

  async resumeThread(threadId: string, cwd?: string | null, developerInstructions?: string): Promise<any> {
    return this.request("thread/resume", {
      threadId,
      cwd: cwd ?? null,
      model: this.config.model,
      approvalPolicy: "on-request",
      sandbox: "workspace-write",
      developerInstructions: developerInstructions ?? null,
      persistExtendedHistory: true
    });
  }

  async startTurn(threadId: string, text: string, cwd?: string | null, attachments: CodexTurnInput[] = []): Promise<any> {
    return this.request("turn/start", {
      threadId,
      input: buildTurnInput(text, attachments),
      cwd: cwd ?? null,
      model: this.config.model,
      effort: this.config.reasoningEffort
    });
  }

  async interrupt(threadId: string, turnId: string): Promise<any> {
    return this.request("turn/interrupt", { threadId, turnId });
  }

  async readDirectory(path: string): Promise<any> {
    return this.request("fs/readDirectory", { path });
  }

  async readFile(path: string): Promise<any> {
    return this.request("fs/readFile", { path });
  }

  async listCapabilities(): Promise<{ plugins: unknown; skills: unknown; apps: unknown; mcp: unknown }> {
    const [plugins, skills, apps, mcp] = await Promise.all([
      this.request("plugin/list", {}),
      this.request("skills/list", {}),
      this.request("app/list", {}),
      this.request("mcpServerStatus/list", {}, 5000).catch((error) => ({ error: String(error) }))
    ]);
    return { plugins, skills, apps, mcp };
  }

  private async connect(url: string): Promise<void> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 50; attempt++) {
      try {
        this.socket = await this.openSocket(url);
        return;
      } catch (error) {
        lastError = error;
        await sleep(200);
      }
    }
    throw new Error(`Could not connect to Codex app-server at ${url}: ${String(lastError)}`);
  }

  private openSocket(url: string): Promise<WebSocketLike> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      const failTimer = setTimeout(() => reject(new Error("websocket open timeout")), 2000);
      socket.addEventListener("open", () => {
        clearTimeout(failTimer);
        socket.addEventListener("message", (event) => this.handleMessage(String(event.data)));
        socket.addEventListener("close", () => this.emit("close"));
        socket.addEventListener("error", (event) => this.emit("socketError", event));
        resolve(socket);
      });
      socket.addEventListener("error", (event) => {
        clearTimeout(failTimer);
        reject(new Error(`websocket error: ${String(event)}`));
      });
    });
  }

  private handleMessage(raw: string): void {
    let message: JsonRpcMessage;
    try {
      message = JSON.parse(raw) as JsonRpcMessage;
    } catch (error) {
      logger.warn("invalid json from codex", { raw, error: String(error) });
      return;
    }
    if ("id" in message && ("result" in message || "error" in message)) {
      this.handleResponse(message as JsonRpcResponse);
      return;
    }
    if ("id" in message && "method" in message) {
      this.emit("serverRequest", message as JsonRpcRequest);
      return;
    }
    if ("method" in message) {
      this.emit("notification", message as JsonRpcNotification);
    }
  }

  private handleResponse(message: JsonRpcResponse): void {
    const pending = this.pending.get(message.id);
    if (!pending) return;
    clearTimeout(pending.timeout);
    this.pending.delete(message.id);
    if (message.error) {
      pending.reject(new Error(message.error.message));
    } else {
      pending.resolve(message.result);
    }
  }
}

export function buildTurnInput(text: string, attachments: CodexTurnInput[] = []): CodexTurnInput[] {
  return [{ type: "text", text, text_elements: [] }, ...attachments];
}
