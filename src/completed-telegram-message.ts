import type { TelegramAdapter } from "./telegram-adapter.js";

export class CompletedTelegramMessage {
  private text = "";
  private sent = false;

  constructor(
    private readonly telegram: TelegramAdapter,
    private readonly chatId: number
  ) {}

  append(delta: string): void {
    this.text += delta;
  }

  currentText(): string {
    return this.text;
  }

  async send(text = this.text): Promise<boolean> {
    if (this.sent) return false;
    const clean = text.trim();
    if (!clean) return false;
    this.sent = true;
    await this.telegram.sendMessage(this.chatId, clean);
    return true;
  }
}
