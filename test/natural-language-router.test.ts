import test from "node:test";
import assert from "node:assert/strict";
import { NaturalLanguageRouter, parseRecordingDurationSeconds } from "../src/natural-language-router.js";

test("classifies emergency/status messages", () => {
  const router = new NaturalLanguageRouter();
  assert.equal(router.classify("/status").kind, "status");
  assert.equal(router.classify("what's your status?").kind, "continue");
  assert.equal(router.classify("/stop").kind, "stop");
  assert.equal(router.classify("/cancel").kind, "stop");
  assert.equal(router.classify("interrupt").kind, "stop");
  assert.equal(router.classify("lock yourself").kind, "lock");
});

test("classifies thread routing naturally", () => {
  const router = new NaturalLanguageRouter();
  assert.deepEqual(router.classify("start a new thread about OpenClaw").kind, "new_thread");
  assert.deepEqual(router.classify("switch to the capstone thread").kind, "switch_thread");
});

test("classifies file, computer, and capability requests", () => {
  const router = new NaturalLanguageRouter();
  assert.equal(router.classify("find the latest pdf in downloads").kind, "file");
  assert.equal(router.classify("use my computer to take a screenshot").kind, "computer");
  assert.equal(router.classify("search the web for latest codex docs").kind, "capability");
  assert.equal(router.classify("please continue").kind, "continue");
});

test("classifies presence and heartbeat requests", () => {
  const router = new NaturalLanguageRouter();
  assert.deepEqual(router.classify("/whoami"), {
    kind: "presence",
    text: "/whoami",
    action: "describe"
  });
  assert.equal(router.classify("who are you?").kind, "continue");
  assert.equal(router.classify("/pulse").kind, "presence");
  assert.equal(router.classify("pulse").kind, "continue");
  assert.deepEqual(router.classify("/heartbeat on"), {
    kind: "presence",
    text: "/heartbeat on",
    action: "heartbeat_on"
  });
  assert.deepEqual(router.classify("/heartbeat off"), {
    kind: "presence",
    text: "/heartbeat off",
    action: "heartbeat_off"
  });
});

test("classifies screen recording requests", () => {
  const router = new NaturalLanguageRouter();
  assert.deepEqual(router.classify("record my screen for 10 seconds"), {
    kind: "screen_recording",
    text: "record my screen for 10 seconds",
    action: "start",
    durationSeconds: 10
  });
  assert.equal(router.classify("stop recording").kind, "screen_recording");
  assert.deepEqual(router.classify("/record status"), {
    kind: "screen_recording",
    text: "/record status",
    action: "status"
  });
  assert.equal(router.classify("send last recording").kind, "screen_recording");
});

test("parses screen recording durations", () => {
  assert.equal(parseRecordingDurationSeconds("/record 9"), 9);
  assert.equal(parseRecordingDurationSeconds("record for 2 minutes"), 120);
  assert.equal(parseRecordingDurationSeconds("quick screen recording"), 10);
  assert.equal(parseRecordingDurationSeconds("record screen for 500 seconds"), 120);
});
