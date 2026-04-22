export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export type AutoApprovalConfig = {
  safeAutoOnly: boolean;
  allowNormalReads: boolean;
  allowNormalWrites: boolean;
  allowNormalShell: boolean;
  allowWebAndMcp: boolean;
  promptForSecrets: boolean;
  promptForDestructiveOps: boolean;
  promptForExternalSend: boolean;
  promptForSystemChanges: boolean;
  promptForPurchases: boolean;
  promptForCredentialEntry: boolean;
};

export type CodexClawConfig = {
  launchAgentLabel: string;
  telegramBotTokenEnv: string;
  allowedTelegramUserIds: string[];
  codexBinary: string;
  model: string;
  reasoningEffort: "medium" | "high" | "xhigh";
  userSpaceRoots: string[];
  protectedPathPatterns: string[];
  stateDir: string;
  auditDbPath: string;
  attachmentDir: string;
  recordingDir: string;
  appServerPort?: number;
  approvalTimeoutMs: number;
  maxTelegramMessageChars: number;
  heartbeatIntervalMs: number;
  heartbeatTelegramDefault: boolean;
  autoApproval: AutoApprovalConfig;
};

export type AuditEvent = {
  actor: "telegram" | "codex" | "system";
  eventType: string;
  payload?: JsonValue;
};

export type RouteIntent =
  | { kind: "status"; text: string }
  | { kind: "stop"; text: string }
  | { kind: "lock"; text: string }
  | { kind: "presence"; text: string; action: "describe" | "pulse" | "heartbeat_on" | "heartbeat_off" }
  | { kind: "screen_recording"; text: string; action: "start" | "stop" | "status" | "playback"; durationSeconds?: number }
  | { kind: "new_thread"; text: string; topic: string }
  | { kind: "switch_thread"; text: string; query: string }
  | { kind: "computer"; text: string }
  | { kind: "file"; text: string }
  | { kind: "capability"; text: string }
  | { kind: "continue"; text: string };

export type TelegramInboundMessage = {
  updateId: number;
  chatId: number;
  userId: number;
  text?: string;
  messageId?: number;
  document?: TelegramFileRef;
  photo?: TelegramFileRef;
};

export type TelegramFileRef = {
  fileId: string;
  fileName?: string;
  mimeType?: string;
};

export type PendingApproval = {
  id: string;
  serverRequestId: string | number;
  method: string;
  risk: string;
  summary: string;
  params: Record<string, unknown>;
  createdAt: number;
};

export type PolicyDecision = {
  allow: boolean;
  autoApprove: boolean;
  risk: "safe" | "sensitive" | "blocked";
  reason: string;
};

export type JsonRpcRequest = {
  jsonrpc: "2.0";
  id: string | number;
  method: string;
  params?: unknown;
};

export type JsonRpcResponse = {
  jsonrpc: "2.0";
  id: string | number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

export type JsonRpcNotification = {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
};

export type JsonRpcMessage = JsonRpcRequest | JsonRpcResponse | JsonRpcNotification;
