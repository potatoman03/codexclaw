import type { CodexClawConfig, PolicyDecision } from "./types.js";
import { compactWhitespace, isWithin } from "./util.js";

const DESTRUCTIVE_COMMAND_RE =
  /\b(rm\s+(-[^\s]*r[^\s]*|--recursive)|srm|diskutil|mkfs|dd\s+if=|chmod\s+(-R|777)|chown\s+-R|launchctl\s+(bootout|remove)|killall|pkill|security\s+(find|dump|export)|defaults\s+write|osascript|sudo)\b/i;

const EXTERNAL_SEND_RE =
  /\b(curl|wget|scp|rsync|sftp|ftp|nc|ncat)\b.*\b(upload|--upload-file|-F|--form|-d|--data|@\/|:\/\/)/i;

const PURCHASE_RE = /\b(buy|purchase|checkout|pay|payment|stripe|wire|transfer|approve purchase)\b/i;
const CREDENTIAL_RE = /\b(password|passcode|2fa|otp|one-time|credential|secret|token|api key|private key)\b/i;
const SYSTEM_CHANGE_RE =
  /\b(system settings|privacy|accessibility|screen recording|full disk access|keychain|launchagent|daemon|login item|firewall|vpn)\b/i;

export class MacAccessPolicy {
  constructor(private readonly config: CodexClawConfig) {}

  evaluatePath(path: string, operation: "read" | "write" | "delete" = "read"): PolicyDecision {
    if (!this.isUnderUserSpace(path)) {
      return {
        allow: false,
        autoApprove: false,
        risk: "blocked",
        reason: "Path is outside configured user-space roots."
      };
    }
    if (this.isProtectedPath(path)) {
      return {
        allow: true,
        autoApprove: false,
        risk: "sensitive",
        reason: "Path matches a protected secret/app/system pattern."
      };
    }
    if (operation === "delete") {
      return {
        allow: true,
        autoApprove: false,
        risk: "sensitive",
        reason: "Deletes require explicit approval."
      };
    }
    return {
      allow: true,
      autoApprove: operation === "read" ? this.config.autoApproval.allowNormalReads : this.config.autoApproval.allowNormalWrites,
      risk: "safe",
      reason: "Path is inside configured user-space roots."
    };
  }

  evaluateCommand(command: string, cwd?: string | null): PolicyDecision {
    const normalized = compactWhitespace(command);
    if (cwd) {
      const cwdDecision = this.evaluatePath(cwd, "read");
      if (!cwdDecision.allow) return cwdDecision;
    }
    if (DESTRUCTIVE_COMMAND_RE.test(normalized)) {
      return { allow: true, autoApprove: false, risk: "sensitive", reason: "Command looks destructive or system-level." };
    }
    if (EXTERNAL_SEND_RE.test(normalized)) {
      return { allow: true, autoApprove: false, risk: "sensitive", reason: "Command may send local data externally." };
    }
    if (CREDENTIAL_RE.test(normalized)) {
      return { allow: true, autoApprove: false, risk: "sensitive", reason: "Command references credentials or secrets." };
    }
    if (PURCHASE_RE.test(normalized)) {
      return { allow: true, autoApprove: false, risk: "sensitive", reason: "Command references payment or purchase." };
    }
    if (SYSTEM_CHANGE_RE.test(normalized)) {
      return { allow: true, autoApprove: false, risk: "sensitive", reason: "Command references macOS/system settings." };
    }
    return {
      allow: true,
      autoApprove: this.config.autoApproval.allowNormalShell,
      risk: "safe",
      reason: "Command is within safe auto-approval policy."
    };
  }

  evaluateNaturalLanguage(text: string): PolicyDecision {
    if (CREDENTIAL_RE.test(text)) {
      return { allow: true, autoApprove: false, risk: "sensitive", reason: "Request may involve credentials or secrets." };
    }
    if (PURCHASE_RE.test(text)) {
      return { allow: true, autoApprove: false, risk: "sensitive", reason: "Request may involve payment or purchase." };
    }
    if (SYSTEM_CHANGE_RE.test(text)) {
      return { allow: true, autoApprove: false, risk: "sensitive", reason: "Request may change system settings." };
    }
    return { allow: true, autoApprove: true, risk: "safe", reason: "Natural-language request is safe to route." };
  }

  isUnderUserSpace(path: string): boolean {
    return this.config.userSpaceRoots.some((root) => isWithin(path, root));
  }

  isProtectedPath(path: string): boolean {
    const lower = path.toLowerCase();
    return this.config.protectedPathPatterns.some((pattern) => lower.includes(pattern.toLowerCase()));
  }
}
