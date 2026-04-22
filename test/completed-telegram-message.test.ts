import test from "node:test";
import assert from "node:assert/strict";
import { CompletedTelegramMessage } from "../src/completed-telegram-message.js";

class FakeTelegram {
  sent: string[] = [];

  async sendMessage(_chatId: number, text: string): Promise<void> {
    this.sent.push(text);
  }
}

test("completed Telegram message buffers deltas until send", async () => {
  const telegram = new FakeTelegram();
  const message = new CompletedTelegramMessage(telegram as any, 1);
  message.append("yeah");
  message.append(", I'm here");
  assert.equal(message.currentText(), "yeah, I'm here");
  assert.deepEqual(telegram.sent, []);
  assert.equal(await message.send(), true);
  assert.deepEqual(telegram.sent, ["yeah, I'm here"]);
});

test("completed Telegram message sends only once", async () => {
  const telegram = new FakeTelegram();
  const message = new CompletedTelegramMessage(telegram as any, 1);
  message.append("first");
  assert.equal(await message.send("authoritative final text"), true);
  assert.equal(await message.send("duplicate"), false);
  assert.deepEqual(telegram.sent, ["authoritative final text"]);
});
