import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureDir } from "./util.js";

export type RuntimeSession = {
  activeThreadId?: string;
  activeCwd?: string;
  lastChatId?: number;
  heartbeatToTelegram: boolean;
  locked: boolean;
  updatedAt: string;
};

export class SessionStore {
  private readonly path: string;
  private session: RuntimeSession;

  constructor(stateDir: string) {
    ensureDir(stateDir);
    this.path = join(stateDir, "session.json");
    this.session = this.load();
  }

  get(): RuntimeSession {
    return { ...this.session };
  }

  update(patch: Partial<RuntimeSession>): RuntimeSession {
    this.session = { ...this.session, ...patch, updatedAt: new Date().toISOString() };
    writeFileSync(this.path, JSON.stringify(this.session, null, 2));
    return this.get();
  }

  private load(): RuntimeSession {
    if (!existsSync(this.path)) {
      return { locked: false, heartbeatToTelegram: false, updatedAt: new Date().toISOString() };
    }
    const parsed = JSON.parse(readFileSync(this.path, "utf8")) as Partial<RuntimeSession>;
    return {
      locked: false,
      heartbeatToTelegram: false,
      updatedAt: new Date().toISOString(),
      ...parsed
    };
  }
}
