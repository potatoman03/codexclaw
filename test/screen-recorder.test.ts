import test from "node:test";
import assert from "node:assert/strict";
import {
  buildScreencaptureArgs,
  clampRecordingDuration,
  makeRecordingPath,
  makeScreenRecordingApprovalSummary
} from "../src/screen-recorder.js";

test("builds macOS screencapture video args without audio by default", () => {
  assert.deepEqual(buildScreencaptureArgs("/tmp/out.mov", { durationSeconds: 8, showClicks: true }), [
    "-v",
    "-V8",
    "-x",
    "-k",
    "/tmp/out.mov"
  ]);
});

test("builds macOS screencapture args with display and audio when requested", () => {
  assert.deepEqual(buildScreencaptureArgs("/tmp/out.mov", { durationSeconds: 3, display: 2, includeAudio: true }), [
    "-v",
    "-V3",
    "-x",
    "-D2",
    "-g",
    "/tmp/out.mov"
  ]);
});

test("clamps screen recording duration", () => {
  assert.equal(clampRecordingDuration(0), 1);
  assert.equal(clampRecordingDuration(10.4), 10);
  assert.equal(clampRecordingDuration(999), 120);
});

test("builds deterministic recording paths", () => {
  assert.equal(
    makeRecordingPath("/Users/example/.codexclaw/recordings", Date.parse("2026-04-19T15:00:00.000Z"), "recording_abc"),
    "/Users/example/.codexclaw/recordings/2026-04-19T15-00-00-000Z-recording_abc.mov"
  );
});

test("approval summary calls out screen recording risk", () => {
  const summary = makeScreenRecordingApprovalSummary(
    { durationSeconds: 12, includeAudio: false, showClicks: true },
    "/Users/example/.codexclaw/recordings/out.mov"
  );
  assert.match(summary, /Duration: 12s/);
  assert.match(summary, /Audio: off/);
  assert.match(summary, /private chats/);
});
