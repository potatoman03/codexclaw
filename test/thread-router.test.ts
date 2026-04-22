import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionStore } from "../src/session-store.js";
import { ThreadRouter } from "../src/thread-router.js";

class FakeCodex {
  resumed: string[] = [];
  started = 0;
  failResume = false;

  async resumeThread(threadId: string) {
    this.resumed.push(threadId);
    if (this.failResume) throw new Error(`thread not found: ${threadId}`);
    return { thread: { id: threadId, cwd: "/tmp", preview: "old" } };
  }

  async startThread() {
    this.started += 1;
    return { thread: { id: `new-${this.started}`, cwd: "/tmp", preview: "new" } };
  }

  async listThreads() {
    return { data: [] };
  }
}

test("ensureThread resumes valid active thread", async () => {
  const sessions = new SessionStore(mkdtempSync(join(tmpdir(), "codexclaw-thread-")));
  sessions.update({ activeThreadId: "old-1" });
  const codex = new FakeCodex();
  const router = new ThreadRouter(codex as any, sessions);
  assert.equal(await router.ensureThread("/tmp"), "old-1");
  assert.deepEqual(codex.resumed, ["old-1"]);
});

test("ensureThread recovers from stale active thread", async () => {
  const sessions = new SessionStore(mkdtempSync(join(tmpdir(), "codexclaw-thread-")));
  sessions.update({ activeThreadId: "missing-1" });
  const codex = new FakeCodex();
  codex.failResume = true;
  const router = new ThreadRouter(codex as any, sessions);
  assert.equal(await router.ensureThread("/tmp"), "new-1");
  assert.equal(sessions.get().activeThreadId, "new-1");
});
