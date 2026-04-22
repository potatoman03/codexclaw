import test from "node:test";
import assert from "node:assert/strict";
import { buildRemotePrompt, loadPromptLibrary } from "../src/prompt-library.js";

test("loads soul markdown files into the remote prompt library", () => {
  const library = loadPromptLibrary();
  assert.match(library, /Jeff Identity/);
  assert.match(library, /Name: Jeff/);
  assert.match(library, /Heartbeat/);
  assert.match(library, /Visible Token Stream/);
});

test("builds task prompts with soul instructions included", () => {
  const prompt = buildRemotePrompt("computer", "take a screenshot");
  assert.match(prompt, /Jeff Identity/);
  assert.match(prompt, /Use computer-use if appropriate/);
  assert.match(prompt, /take a screenshot/);
});

test("prompt library discourages status-label replies for casual chat", () => {
  const library = loadPromptLibrary();
  assert.match(library, /Do not prefix normal replies with `Started`/);
  assert.match(library, /A casual “hey” should not trigger heartbeat language/);
  assert.match(library, /slash diagnostic command/);
  assert.match(library, /Started: recording the contact and pulsing/);
});
