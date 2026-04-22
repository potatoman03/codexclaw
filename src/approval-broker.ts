import { EventEmitter } from "node:events";
import type { CodexAppServerClient } from "./codex-app-server-client.js";
import type { JsonRpcRequest, PendingApproval } from "./types.js";
import { MacAccessPolicy } from "./mac-access-policy.js";
import { makeId } from "./util.js";

export class ApprovalBroker extends EventEmitter {
  private pending = new Map<string, PendingApproval>();

  constructor(
    private readonly policy: MacAccessPolicy,
    private readonly codex: CodexAppServerClient
  ) {
    super();
  }

  async handleServerRequest(request: JsonRpcRequest): Promise<void> {
    const method = request.method;
    const params = (request.params ?? {}) as Record<string, unknown>;

    if (method === "item/commandExecution/requestApproval" || method === "execCommandApproval") {
      const command = String(params.command ?? "");
      const cwd = typeof params.cwd === "string" ? params.cwd : null;
      const decision = this.policy.evaluateCommand(command, cwd);
      if (decision.allow && decision.autoApprove) {
        this.codex.respond(request.id, { decision: "accept" });
        this.emit("autoApproved", { method, command, cwd, reason: decision.reason });
        return;
      }
      this.queue(request, decision.reason, `Command: ${command}\nCwd: ${cwd ?? "(unknown)"}\nReason: ${decision.reason}`);
      return;
    }

    if (method === "item/fileChange/requestApproval" || method === "applyPatchApproval") {
      const grantRoot = typeof params.grantRoot === "string" ? params.grantRoot : undefined;
      const path = grantRoot ?? String(params.cwd ?? "");
      const decision = path ? this.policy.evaluatePath(path, "write") : { allow: true, autoApprove: false, risk: "sensitive" as const, reason: "File change needs review." };
      if (decision.allow && decision.autoApprove) {
        this.codex.respond(request.id, { decision: "accept" });
        this.emit("autoApproved", { method, path, reason: decision.reason });
        return;
      }
      this.queue(request, decision.reason, `File change: ${path || "(unknown)"}\nReason: ${decision.reason}`);
      return;
    }

    if (method === "mcpServer/elicitation/request" || method === "item/tool/requestUserInput") {
      this.queue(request, "Tool needs user input.", `Tool/user input requested by Codex.\nMethod: ${method}`);
      return;
    }

    if (method === "item/permissions/requestApproval") {
      this.queue(request, "Additional permissions requested.", "Codex requested extra permissions.");
      return;
    }

    if (method === "item/tool/call") {
      this.queue(request, "Dynamic tool call requested.", "Codex requested a dynamic tool call.");
      return;
    }

    this.codex.respondError(request.id, `Unsupported server request: ${method}`);
  }

  listPending(): PendingApproval[] {
    return [...this.pending.values()];
  }

  cancelAll(): number {
    const approvals = [...this.pending.values()];
    this.pending.clear();
    for (const approval of approvals) {
      this.codex.respond(approval.serverRequestId, this.responseFor(approval.method, false));
    }
    return approvals.length;
  }

  resolve(action: "approve" | "deny" | "stop" | "lock", approvalId: string): PendingApproval | undefined {
    const approval = this.pending.get(approvalId);
    if (!approval) return undefined;
    this.pending.delete(approvalId);

    if (action === "approve") {
      this.codex.respond(approval.serverRequestId, this.responseFor(approval.method, true));
    } else {
      this.codex.respond(approval.serverRequestId, this.responseFor(approval.method, false));
    }
    return approval;
  }

  private queue(request: JsonRpcRequest, risk: string, summary: string): void {
    const approval: PendingApproval = {
      id: makeId("approval"),
      serverRequestId: request.id,
      method: request.method,
      risk,
      summary,
      params: (request.params ?? {}) as Record<string, unknown>,
      createdAt: Date.now()
    };
    this.pending.set(approval.id, approval);
    this.emit("approvalRequired", approval);
  }

  private responseFor(method: string, approved: boolean): unknown {
    if (method === "mcpServer/elicitation/request") {
      return { action: approved ? "accept" : "decline", content: null, _meta: null };
    }
    if (method === "item/tool/requestUserInput") {
      return { answers: {} };
    }
    if (method === "item/permissions/requestApproval") {
      return approved ? { permissions: {}, scope: "session" } : { permissions: {}, scope: "none" };
    }
    if (method === "item/tool/call") {
      return approved ? { status: "approved" } : { status: "denied" };
    }
    return { decision: approved ? "accept" : "decline" };
  }
}
