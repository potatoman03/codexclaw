import test from "node:test";
import assert from "node:assert/strict";
import { chunkText, renderMarkdownToTelegramHtml } from "../src/telegram-adapter.js";

test("chunks long Telegram messages", () => {
  const chunks = chunkText("a\n".repeat(20), 10);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 10));
});

test("returns placeholder for empty message", () => {
  assert.deepEqual(chunkText("", 10), ["(empty)"]);
});

test("renders common markdown to Telegram HTML", () => {
  assert.equal(
    renderMarkdownToTelegramHtml("Price: **$7,349.00** from [Apple](https://www.apple.com/shop). Use `M5`."),
    'Price: <b>$7,349.00</b> from <a href="https://www.apple.com/shop">Apple</a>. Use <code>M5</code>.'
  );
});

test("escapes unsafe html while rendering markdown", () => {
  assert.equal(renderMarkdownToTelegramHtml("**<ok>** & <bad>"), "<b>&lt;ok&gt;</b> &amp; &lt;bad&gt;");
});
