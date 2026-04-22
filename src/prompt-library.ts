import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REMOTE_CONTROL_INSTRUCTIONS } from "./remote-instructions.js";

const SOUL_DIR = join(process.cwd(), "soul");

export function loadPromptLibrary(): string {
  const sections = [REMOTE_CONTROL_INSTRUCTIONS.trim()];
  if (existsSync(SOUL_DIR)) {
    const files = readdirSync(SOUL_DIR)
      .filter((file) => file.endsWith(".md") && !file.startsWith("._"))
      .sort();
    for (const file of files) {
      sections.push(readFileSync(join(SOUL_DIR, file), "utf8").trim());
    }
  }
  return sections.join("\n\n---\n\n");
}

export function buildRemotePrompt(kind: string, text: string): string {
  const base = loadPromptLibrary();
  if (kind === "computer") {
    return `${base}\n\nUse computer-use if appropriate. Return screenshots or visual state when useful. User request: ${text}`;
  }
  if (kind === "file") {
    return `${base}\n\nThis may involve files under the configured user-space roots. Respect protected paths and ask before sensitive access. User request: ${text}`;
  }
  if (kind === "capability") {
    return `${base}\n\nUse web search, plugins, skills, apps, or MCP if helpful. User request: ${text}`;
  }
  return `${base}\n\nUser request: ${text}`;
}
