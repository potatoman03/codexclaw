import { createWriteStream } from "node:fs";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { CodexClawConfig, PendingApproval, TelegramFileRef, TelegramInboundMessage } from "./types.js";
import { ensureDir } from "./util.js";

type TelegramUpdate = {
  update_id: number;
  message?: {
    message_id: number;
    chat: { id: number };
    from?: { id: number };
    text?: string;
    document?: { file_id: string; file_name?: string; mime_type?: string };
    photo?: Array<{ file_id: string; file_size?: number }>;
  };
  callback_query?: {
    id: string;
    from: { id: number };
    message?: { chat: { id: number }; message_id: number };
    data?: string;
  };
};

export type TelegramHandlers = {
  onMessage(message: TelegramInboundMessage): Promise<void>;
  onApprovalAction(action: string, userId: number, chatId: number): Promise<void>;
};

export class TelegramAdapter {
  private offset = 0;
  private running = false;

  constructor(
    private readonly token: string,
    private readonly config: CodexClawConfig,
    private readonly handlers: TelegramHandlers
  ) {}

  async start(): Promise<void> {
    this.running = true;
    while (this.running) {
      try {
        const updates = await this.api<TelegramUpdate[]>("getUpdates", {
          timeout: 30,
          offset: this.offset,
          allowed_updates: ["message", "callback_query"]
        });
        for (const update of updates) {
          this.offset = Math.max(this.offset, update.update_id + 1);
          await this.handleUpdate(update);
        }
      } catch (error) {
        console.error("Telegram polling error", error);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  }

  stop(): void {
    this.running = false;
  }

  async sendMessage(chatId: number, text: string): Promise<void> {
    const chunks = chunkText(text, Math.min(this.config.maxTelegramMessageChars, 3000));
    for (const chunk of chunks) {
      await this.sendFormattedText("sendMessage", {
        chat_id: chatId,
        text: chunk,
        disable_web_page_preview: true
      });
    }
  }

  async sendSingleMessage(chatId: number, text: string): Promise<number> {
    const result = await this.sendFormattedText<{ message_id: number }>("sendMessage", {
      chat_id: chatId,
      text: clampTelegramText(text),
      disable_web_page_preview: true
    });
    return result.message_id;
  }

  async editMessage(chatId: number, messageId: number, text: string): Promise<void> {
    await this.sendFormattedText("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: clampTelegramText(text),
      disable_web_page_preview: true
    });
  }

  async sendApproval(chatId: number, approval: PendingApproval): Promise<void> {
    await this.api("sendMessage", {
      chat_id: chatId,
      text: `Approval required\n\nRisk: ${approval.risk}\n${approval.summary}`,
      reply_markup: {
        inline_keyboard: [
          [
            { text: "Approve once", callback_data: `approve:${approval.id}` },
            { text: "Deny", callback_data: `deny:${approval.id}` }
          ],
          [
            { text: "Stop", callback_data: `stop:${approval.id}` },
            { text: "Lock", callback_data: `lock:${approval.id}` }
          ]
        ]
      }
    });
  }

  async sendDocument(chatId: number, path: string, caption?: string): Promise<void> {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("document", new Blob([await import("node:fs/promises").then((fs) => fs.readFile(path))]), basename(path));
    if (caption) form.append("caption", caption);
    await this.formApi("sendDocument", form);
  }

  async sendPhoto(chatId: number, path: string, caption?: string): Promise<void> {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("photo", new Blob([await import("node:fs/promises").then((fs) => fs.readFile(path))]), basename(path));
    if (caption) form.append("caption", caption);
    await this.formApi("sendPhoto", form);
  }

  async sendPhotoUrl(chatId: number, url: string, caption?: string): Promise<void> {
    await this.api("sendPhoto", {
      chat_id: chatId,
      photo: url,
      ...(caption ? { caption } : {})
    });
  }

  async downloadFile(file: TelegramFileRef): Promise<string> {
    ensureDir(this.config.attachmentDir);
    const info = await this.api<{ file_path: string }>("getFile", { file_id: file.fileId });
    const url = `https://api.telegram.org/file/bot${this.token}/${info.file_path}`;
    const safeName = (file.fileName ?? basename(info.file_path)).replace(/[^a-zA-Z0-9._-]/g, "_");
    const target = join(this.config.attachmentDir, `${Date.now()}-${safeName}`);
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`Telegram file download failed: ${response.status}`);
    await pipeline(response.body, createWriteStream(target));
    return target;
  }

  private async handleUpdate(update: TelegramUpdate): Promise<void> {
    if (update.callback_query) {
      const chatId = update.callback_query.message?.chat.id;
      if (!chatId || !update.callback_query.data) return;
      if (!this.isAllowed(update.callback_query.from.id)) return;
      await this.api("answerCallbackQuery", { callback_query_id: update.callback_query.id });
      await this.handlers.onApprovalAction(update.callback_query.data, update.callback_query.from.id, chatId);
      return;
    }

    const message = update.message;
    if (!message?.from || !this.isAllowed(message.from.id)) return;
    const photo = message.photo?.at(-1);
    await this.handlers.onMessage({
      updateId: update.update_id,
      chatId: message.chat.id,
      userId: message.from.id,
      messageId: message.message_id,
      text: message.text,
      document: message.document
        ? {
            fileId: message.document.file_id,
            fileName: message.document.file_name,
            mimeType: message.document.mime_type
          }
        : undefined,
      photo: photo ? { fileId: photo.file_id } : undefined
    });
  }

  private isAllowed(userId: number): boolean {
    return this.config.allowedTelegramUserIds.includes(String(userId));
  }

  private async api<T>(method: string, body: Record<string, unknown>): Promise<T> {
    const response = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    const payload = (await response.json()) as { ok: boolean; result?: T; description?: string };
    if (!payload.ok) throw new Error(`Telegram ${method} failed: ${payload.description ?? response.status}`);
    return payload.result as T;
  }

  private async sendFormattedText<T>(method: string, body: Record<string, unknown>): Promise<T> {
    const rawText = String(body.text ?? "");
    try {
      return await this.api<T>(method, {
        ...body,
        text: renderMarkdownToTelegramHtml(rawText),
        parse_mode: "HTML"
      });
    } catch (error) {
      return this.api<T>(method, body);
    }
  }

  private async formApi<T>(method: string, form: FormData): Promise<T> {
    const response = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: "POST",
      body: form
    });
    const payload = (await response.json()) as { ok: boolean; result?: T; description?: string };
    if (!payload.ok) throw new Error(`Telegram ${method} failed: ${payload.description ?? response.status}`);
    return payload.result as T;
  }
}

function clampTelegramText(text: string): string {
  if (!text.trim()) return "…";
  if (text.length <= 3900) return text;
  return `${text.slice(0, 3800)}\n\n…`;
}

export function chunkText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text || "(empty)"];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxChars) {
    let cut = remaining.lastIndexOf("\n", maxChars);
    if (cut < maxChars * 0.5) cut = maxChars;
    chunks.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export function renderMarkdownToTelegramHtml(markdown: string): string {
  if (!markdown.trim()) return "…";
  const placeholders: string[] = [];
  const stash = (html: string): string => {
    const token = `\uE000${placeholders.length}\uE001`;
    placeholders.push(html);
    return token;
  };

  let text = markdown.replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, (_match, code: string) => {
    return stash(`<pre>${escapeHtml(code.trim())}</pre>`);
  });

  text = text.replace(/`([^`\n]+)`/g, (_match, code: string) => {
    return stash(`<code>${escapeHtml(code)}</code>`);
  });

  text = text.replace(/\[([^\]]+)]\((https?:\/\/[\s\S]*?)\)/g, (_match, label: string, url: string) => {
    const cleanUrl = String(url).replace(/\s+/g, "");
    return stash(`<a href="${escapeHtmlAttribute(cleanUrl)}">${escapeHtml(label)}</a>`);
  });

  text = escapeHtml(text);
  text = text.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  text = text.replace(/\uE000(\d+)\uE001/g, (_match, index: string) => placeholders[Number(index)] ?? "");
  return text;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}
