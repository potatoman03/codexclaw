import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";

export function ensureParent(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
}

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true });
}

export function makeId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

export function safeJson(value: unknown): string {
  return JSON.stringify(value, (_key, val) => {
    if (typeof val === "string" && /(token|secret|password|credential|authorization)/i.test(_key)) {
      return "[REDACTED]";
    }
    return val;
  });
}

export function tryRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

export function isWithin(candidate: string, root: string): boolean {
  const realCandidate = tryRealpath(candidate);
  const realRoot = tryRealpath(root);
  return realCandidate === realRoot || realCandidate.startsWith(`${realRoot}/`);
}

export function compactWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
