import type { CodexAppServerClient } from "./codex-app-server-client.js";
import type { RouteIntent } from "./types.js";
import type { SessionStore } from "./session-store.js";
import { loadPromptLibrary } from "./prompt-library.js";

type ThreadSummary = {
  id: string;
  name?: string | null;
  preview?: string;
  cwd?: string;
  updatedAt?: number;
};

export class ThreadRouter {
  constructor(
    private readonly codex: CodexAppServerClient,
    private readonly sessions: SessionStore
  ) {}

  async ensureThread(defaultCwd?: string): Promise<string> {
    const current = this.sessions.get().activeThreadId;
    if (current) {
      try {
        await this.codex.resumeThread(current, defaultCwd ?? null, loadPromptLibrary());
        return current;
      } catch (error) {
        this.sessions.update({ activeThreadId: undefined });
      }
    }
    const started = await this.codex.startThread(defaultCwd ?? null, loadPromptLibrary());
    const thread = extractThread(started);
    this.sessions.update({ activeThreadId: thread.id, activeCwd: thread.cwd ?? defaultCwd });
    return thread.id;
  }

  async route(intent: RouteIntent): Promise<{ threadId: string; message?: string }> {
    const session = this.sessions.get();
    if (intent.kind === "new_thread") {
      const started = await this.codex.startThread(session.activeCwd ?? null, loadPromptLibrary());
      const thread = extractThread(started);
      this.sessions.update({ activeThreadId: thread.id, activeCwd: thread.cwd ?? session.activeCwd });
      return { threadId: thread.id, message: `Started a new Codex thread for: ${intent.topic}` };
    }

    if (intent.kind === "switch_thread") {
      const match = await this.findThread(intent.query);
      if (match) {
        await this.codex.resumeThread(match.id, match.cwd ?? session.activeCwd ?? null, loadPromptLibrary());
        this.sessions.update({ activeThreadId: match.id, activeCwd: match.cwd ?? session.activeCwd });
        return { threadId: match.id, message: `Switched to thread: ${match.name ?? match.preview ?? match.id}` };
      }
      const started = await this.codex.startThread(session.activeCwd ?? null, loadPromptLibrary());
      const thread = extractThread(started);
      this.sessions.update({ activeThreadId: thread.id, activeCwd: thread.cwd ?? session.activeCwd });
      return { threadId: thread.id, message: `No matching thread found, so I started a new one.` };
    }

    const threadId = await this.ensureThread(session.activeCwd);
    return { threadId };
  }

  async recoverWithNewThread(reason: string): Promise<{ threadId: string; message: string }> {
    const session = this.sessions.get();
    const started = await this.codex.startThread(session.activeCwd ?? null, loadPromptLibrary());
    const thread = extractThread(started);
    this.sessions.update({ activeThreadId: thread.id, activeCwd: thread.cwd ?? session.activeCwd });
    return {
      threadId: thread.id,
      message: `Recovered: ${reason}. I started a fresh Codex thread.`
    };
  }

  async status(): Promise<string> {
    const session = this.sessions.get();
    const caps = await this.codex.listCapabilities().catch((error) => ({ error: String(error) }));
    return [
      "CodexClaw status",
      `Locked: ${session.locked ? "yes" : "no"}`,
      `Active thread: ${session.activeThreadId ?? "(none)"}`,
      `Active cwd: ${session.activeCwd ?? "(none)"}`,
      `Capabilities: ${"error" in caps ? caps.error : "plugins, skills, apps, MCP available"}`
    ].join("\n");
  }

  async listRecentThreads(): Promise<ThreadSummary[]> {
    const response = await this.codex.listThreads();
    const data = Array.isArray((response as any)?.data) ? (response as any).data : [];
    return data.map((thread: unknown) => toThreadSummary(thread));
  }

  private async findThread(query: string): Promise<ThreadSummary | undefined> {
    const response = await this.codex.listThreads(query);
    const data = Array.isArray((response as any)?.data) ? (response as any).data : [];
    const summaries: ThreadSummary[] = data.map((thread: unknown) => toThreadSummary(thread));
    if (summaries.length === 1) return summaries[0];
    const lower = query.toLowerCase();
    return summaries.find((thread) =>
      [thread.name, thread.preview, thread.cwd, thread.id]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(lower))
    );
  }
}

function extractThread(response: unknown): ThreadSummary {
  const thread = (response as any)?.thread ?? response;
  if (!thread?.id) throw new Error("Codex response did not include a thread id.");
  return toThreadSummary(thread);
}

function toThreadSummary(thread: any): ThreadSummary {
  return {
    id: String(thread.id),
    name: thread.name ?? null,
    preview: thread.preview,
    cwd: thread.cwd,
    updatedAt: thread.updatedAt
  };
}
