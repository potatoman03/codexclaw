import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPdfImagePrompt,
  buildPdfTextPrompt,
  cleanExtractedText,
  isPdfAttachment,
  isUsefulExtractedText
} from "../src/document-processor.js";

test("detects PDF uploads by mime type or extension", () => {
  assert.equal(isPdfAttachment("/tmp/lecture.pdf"), true);
  assert.equal(isPdfAttachment("/tmp/upload.bin", "application/pdf"), true);
  assert.equal(isPdfAttachment("/tmp/image.png", "image/png"), false);
});

test("cleans PDF text extraction output", () => {
  assert.equal(cleanExtractedText("Title\f\n\n  bullet   one  \n\n\n\nbullet two"), "Title\n\nbullet one\n\nbullet two");
});

test("distinguishes selectable text from image-only PDF output", () => {
  assert.equal(isUsefulExtractedText("\f\f\f"), false);
  assert.equal(isUsefulExtractedText("Machine learning ".repeat(20)), true);
});

test("builds a text-first PDF prompt", () => {
  const prompt = buildPdfTextPrompt({
    path: "/Users/example/.codexclaw/attachments/lecture.pdf",
    userText: "summarise this lecture",
    pageCount: 28,
    text: "lecture text",
    truncated: false
  });

  assert.match(prompt, /summarise this lecture/);
  assert.match(prompt, /PDF pages: 28/);
  assert.match(prompt, /Use the extracted text below as the primary source/);
  assert.match(prompt, /lecture text/);
});

test("builds an image-first PDF prompt for slide scans", () => {
  const prompt = buildPdfImagePrompt({
    path: "/Users/example/.codexclaw/attachments/lecture.pdf",
    userText: "summarise this lecture",
    pageCount: 28,
    imageCount: 28,
    maxPages: 32
  });

  assert.match(prompt, /little or no selectable text/);
  assert.match(prompt, /all attached as rendered page images/);
  assert.match(prompt, /Do not run shell rendering\/OCR/);
});
