import { execFile } from "node:child_process";
import { mkdir, readdir } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import type { CodexTurnInput } from "./codex-app-server-client.js";
import { compactWhitespace } from "./util.js";

const MAX_EXTRACTED_TEXT_CHARS = 90_000;
const MIN_USEFUL_TEXT_CHARS = 200;
const MAX_RENDERED_PDF_PAGES = 32;

export type PreparedDocumentTurn = {
  promptText: string;
  attachments: CodexTurnInput[];
  progressMessages: string[];
};

export async function prepareUploadedDocument(path: string, userText: string | undefined, attachmentDir: string, mimeType?: string): Promise<PreparedDocumentTurn | null> {
  if (!isPdfAttachment(path, mimeType)) return null;

  const pageCount = await readPdfPageCount(path);
  const rawText = await extractPdfText(path);
  const text = cleanExtractedText(rawText);

  if (isUsefulExtractedText(text)) {
    const truncated = text.length > MAX_EXTRACTED_TEXT_CHARS;
    return {
      promptText: buildPdfTextPrompt({ path, userText, pageCount, text: truncateText(text, MAX_EXTRACTED_TEXT_CHARS), truncated }),
      attachments: [],
      progressMessages: ["I’m extracting the PDF text directly."]
    };
  }

  const rendered = await renderPdfPages(path, attachmentDir, pageCount);
  return {
    promptText: buildPdfImagePrompt({ path, userText, pageCount, imageCount: rendered.length, maxPages: MAX_RENDERED_PDF_PAGES }),
    attachments: rendered.map((imagePath) => ({ type: "localImage", path: imagePath })),
    progressMessages: [`This PDF is image-based, so I rendered ${rendered.length} page${rendered.length === 1 ? "" : "s"} for visual reading.`]
  };
}

export function isPdfAttachment(path: string, mimeType?: string): boolean {
  return mimeType === "application/pdf" || extname(path).toLowerCase() === ".pdf";
}

export function cleanExtractedText(text: string): string {
  return text
    .replace(/\f/g, "\n\n")
    .replace(/[^\S\r\n]+/g, " ")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function isUsefulExtractedText(text: string): boolean {
  const alphanumeric = text.replace(/[^a-zA-Z0-9]/g, "");
  return alphanumeric.length >= MIN_USEFUL_TEXT_CHARS;
}

export function buildPdfTextPrompt(input: { path: string; userText?: string; pageCount?: number; text: string; truncated: boolean }): string {
  const request = input.userText?.trim() || "Please inspect and summarize this PDF.";
  return [
    request,
    `Uploaded PDF: ${input.path}`,
    input.pageCount ? `PDF pages: ${input.pageCount}` : undefined,
    input.truncated ? `The extracted text was long, so only the first ${MAX_EXTRACTED_TEXT_CHARS} characters are included. Ask to inspect specific pages if more detail is needed.` : undefined,
    "I extracted selectable PDF text locally before starting this turn. Use the extracted text below as the primary source; do not rerun PDF parsing unless something is missing.",
    "Extracted PDF text:",
    input.text
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function buildPdfImagePrompt(input: { path: string; userText?: string; pageCount?: number; imageCount: number; maxPages: number }): string {
  const request = input.userText?.trim() || "Please inspect and summarize this PDF.";
  const pageNote =
    input.pageCount && input.pageCount > input.imageCount
      ? `The PDF has ${input.pageCount} pages; I attached the first ${input.imageCount} rendered pages.`
      : input.pageCount
        ? `The PDF has ${input.pageCount} pages, all attached as rendered page images.`
        : `I attached ${input.imageCount} rendered page images.`;
  return [
    request,
    `Uploaded PDF: ${input.path}`,
    "The PDF has little or no selectable text, so I rendered it locally into page images before starting this turn.",
    pageNote,
    `Use the attached local images as the PDF pages. Do not run shell rendering/OCR unless the attached pages are insufficient. If more than ${input.maxPages} pages are needed, ask for the rest explicitly.`
  ].join("\n\n");
}

async function extractPdfText(path: string): Promise<string> {
  const result = await execFileText("pdftotext", ["-layout", "-enc", "UTF-8", path, "-"], 20_000, 10 * 1024 * 1024);
  return result.stdout;
}

async function readPdfPageCount(path: string): Promise<number | undefined> {
  const result = await execFileText("pdfinfo", [path], 10_000, 512 * 1024);
  const match = result.stdout.match(/^Pages:\s+(\d+)/m);
  return match ? Number(match[1]) : undefined;
}

async function renderPdfPages(path: string, attachmentDir: string, pageCount?: number): Promise<string[]> {
  const limit = Math.max(1, Math.min(pageCount ?? MAX_RENDERED_PDF_PAGES, MAX_RENDERED_PDF_PAGES));
  const renderDir = join(attachmentDir, "rendered-pdfs", `${Date.now()}-${safeFileStem(path)}`);
  await mkdir(renderDir, { recursive: true });
  const prefix = join(renderDir, "page");
  await execFileText("pdftoppm", ["-png", "-r", "120", "-f", "1", "-l", String(limit), path, prefix], 60_000, 1024 * 1024);
  const files = (await readdir(renderDir))
    .filter((file) => file.endsWith(".png"))
    .sort((a, b) => pageNumber(a) - pageNumber(b))
    .map((file) => join(renderDir, file));
  return files;
}

function pageNumber(file: string): number {
  const match = file.match(/-(\d+)\.png$/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

function safeFileStem(path: string): string {
  return basename(path, extname(path)).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "pdf";
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n\n[truncated]`;
}

function execFileText(command: string, args: string[], timeoutMs: number, maxBuffer: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs, maxBuffer }, (error, stdout, stderr) => {
      if (error) {
        resolve({ stdout: "", stderr: compactWhitespace(String(stderr || error.message)) });
        return;
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}
