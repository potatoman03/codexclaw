import { existsSync, statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { TelegramAdapter } from "./telegram-adapter.js";
import { ensureDir } from "./util.js";

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const DOCUMENT_EXTS = new Set([".pdf", ".txt", ".log", ".csv", ".xlsx", ".docx"]);
const VIDEO_EXTS = new Set([".mov", ".mp4", ".m4v"]);
const RELAYABLE_EXTS = new Set([...IMAGE_EXTS, ...DOCUMENT_EXTS, ...VIDEO_EXTS]);
const MIME_EXTS: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif"
};

export class ArtifactRelay {
  private readonly relayedRefs = new Set<string>();

  constructor(
    private readonly telegram: TelegramAdapter,
    private readonly attachmentDir: string
  ) {}

  async maybeRelayPath(chatId: number, path: string, caption?: string): Promise<boolean> {
    if (!existsSync(path)) return false;
    const stat = statSync(path);
    if (!stat.isFile()) return false;
    const ext = extname(path).toLowerCase();
    if (IMAGE_EXTS.has(ext)) {
      await this.telegram.sendPhoto(chatId, path, caption);
    } else {
      await this.telegram.sendDocument(chatId, path, caption);
    }
    return true;
  }

  async maybeRelayReference(chatId: number, ref: string, caption?: string): Promise<boolean> {
    if (ref.startsWith("data:image/")) return this.relayDataImage(chatId, ref, caption);
    if (ref.startsWith("file://")) return this.maybeRelayPath(chatId, fileURLToPath(ref), caption);
    if (/^https?:\/\//i.test(ref)) {
      await this.telegram.sendPhotoUrl(chatId, ref, caption);
      return true;
    }
    if (ref.startsWith("/") && RELAYABLE_EXTS.has(extname(ref).toLowerCase())) {
      return this.maybeRelayPath(chatId, ref, caption);
    }
    return false;
  }

  async relayFromValue(chatId: number, value: unknown, caption?: string, limit = 5): Promise<number> {
    return this.relayReferences(chatId, collectArtifactReferences(value), caption, limit);
  }

  async relayReferences(chatId: number, refs: string[], caption?: string, limit = 1): Promise<number> {
    let count = 0;
    const candidates = [...new Set(refs)].slice(-limit);
    for (const ref of candidates) {
      if (count >= limit) break;
      if (this.relayedRefs.has(ref)) continue;
      if (await this.maybeRelayReference(chatId, ref, caption).catch(() => false)) {
        this.relayedRefs.add(ref);
        count += 1;
      }
    }
    return count;
  }

  private async relayDataImage(chatId: number, dataUrl: string, caption?: string): Promise<boolean> {
    const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl);
    if (!match) return false;
    const ext = MIME_EXTS[match[1].toLowerCase()];
    if (!ext) return false;
    ensureDir(this.attachmentDir);
    const path = join(this.attachmentDir, `artifact-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
    await writeFile(path, Buffer.from(match[2], "base64"));
    await this.telegram.sendPhoto(chatId, path, caption);
    return true;
  }
}

export function collectArtifactReferences(value: unknown): string[] {
  const refs: string[] = [];
  const seen = new Set<unknown>();
  collect(value, refs, seen);
  return [...new Set(refs)];
}

function collect(value: unknown, refs: string[], seen: Set<unknown>): void {
  if (typeof value === "string") {
    collectFromString(value, refs);
    return;
  }
  if (!value || typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);

  const record = value as Record<string, unknown>;
  if (record.type === "imageView" && typeof record.path === "string") refs.push(record.path);
  if (record.type === "imageGeneration") {
    if (typeof record.savedPath === "string") refs.push(record.savedPath);
    if (typeof record.result === "string") collectFromString(record.result, refs);
  }
  if (record.type === "inputImage" && typeof record.imageUrl === "string") refs.push(record.imageUrl);
  if (record.type === "image") {
    const data = firstString(record.data, record.blob, record.dataBase64);
    const mimeType = firstString(record.mimeType, record.mime_type, record.mimetype);
    if (data && mimeType?.startsWith("image/")) refs.push(toDataUrl(data, mimeType));
  }
  if (record.type === "resource" && record.resource && typeof record.resource === "object") {
    const resource = record.resource as Record<string, unknown>;
    const blob = firstString(resource.blob, resource.data, resource.dataBase64);
    const mimeType = firstString(resource.mimeType, resource.mime_type, resource.mimetype);
    const uri = firstString(resource.uri, resource.url);
    if (blob && mimeType?.startsWith("image/")) refs.push(toDataUrl(blob, mimeType));
    if (uri) refs.push(uri);
  }

  for (const child of Object.values(record)) collect(child, refs, seen);
}

function collectFromString(value: string, refs: string[]): void {
  if (value.startsWith("data:image/") || value.startsWith("file://") || /^https?:\/\//i.test(value)) {
    refs.push(value);
    return;
  }
  if (value.startsWith("/") && RELAYABLE_EXTS.has(extname(value).toLowerCase())) {
    refs.push(value);
    return;
  }
  const pathMatches = value.match(/\/(?:Users|Volumes|private\/var|var|tmp)\/[^"']+?\.(?:png|jpg|jpeg|webp|gif|pdf|txt|log|csv|xlsx|docx|mov|mp4|m4v)/gi) ?? [];
  refs.push(...pathMatches.map((match) => match.trim()));
}

function fileURLToPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url.replace(/^file:\/\//i, "");
  }
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && value.length > 0);
}

function toDataUrl(data: string, mimeType: string): string {
  return data.startsWith("data:") ? data : `data:${mimeType};base64,${data}`;
}
