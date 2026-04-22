import test from "node:test";
import assert from "node:assert/strict";
import {
  naturalizeMcpProgress,
  naturalizeCommandStart,
  naturalizeStartedItem,
  naturalizeRoutingMessage,
  naturalizeThreadStatus,
  markAssistantTextForTurn,
  normalizeAssistantText,
  startMessageForIntent
} from "../src/daemon.js";

test("uses natural start messages without thread ids", () => {
  assert.equal(startMessageForIntent("continue"), "I’m on it.");
  assert.match(startMessageForIntent("computer"), /local computer tools/);
});

test("naturalizes routing messages", () => {
  assert.equal(
    naturalizeRoutingMessage("Started a new Codex thread for: x"),
    "I started a fresh working thread for this."
  );
  assert.equal(
    naturalizeRoutingMessage("Recovered: thread not found. I started a fresh Codex thread."),
    "I found a stale thread reference and recovered by starting a fresh one."
  );
});

test("naturalizes thread status objects", () => {
  assert.equal(naturalizeThreadStatus({ type: "active", activeFlags: [] }), "I’m working on it now.");
  assert.equal(naturalizeThreadStatus({ type: "idle" }), null);
});

test("naturalizes command starts without exposing shell syntax", () => {
  assert.equal(
    naturalizeCommandStart("/bin/zsh -lc 'cat /Users/example/.codexclaw/soul.json'"),
    "I’m checking my local CodexClaw state."
  );
  assert.equal(naturalizeCommandStart("npm test"), "I’m running the tests.");
});

test("naturalizes observable started items", () => {
  assert.equal(naturalizeStartedItem({ type: "webSearch" }), "Searching the web.");
  assert.equal(naturalizeStartedItem({ type: "mcpToolCall", server: "computer-use", tool: "screenshot" }), "Using computer-use.");
  assert.equal(naturalizeStartedItem({ type: "dynamicToolCall", tool: "lookup_price" }), "Using lookup_price.");
});

test("filters noisy MCP progress", () => {
  assert.equal(naturalizeMcpProgress("Opening Apple configurator"), "Opening Apple configurator");
  assert.equal(naturalizeMcpProgress('{"raw": true}'), null);
  assert.equal(naturalizeMcpProgress("saved /Users/example/Desktop/screenshot.png"), null);
});

test("normalizes assistant text for dedupe", () => {
  assert.equal(normalizeAssistantText("  Same\nmessage  "), "same message");
});

test("dedupes assistant text per turn", () => {
  const sent = new Map<string, Set<string>>();
  assert.equal(markAssistantTextForTurn(sent, "turn-a", "Same message"), true);
  assert.equal(markAssistantTextForTurn(sent, "turn-a", " same\nmessage "), false);
  assert.equal(markAssistantTextForTurn(sent, "turn-a", "Different message"), true);
  assert.equal(markAssistantTextForTurn(sent, "turn-b", "Same message"), true);
});
