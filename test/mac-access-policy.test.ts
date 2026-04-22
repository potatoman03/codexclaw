import test from "node:test";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { defaultConfig } from "../src/config.js";
import { MacAccessPolicy } from "../src/mac-access-policy.js";

const home = homedir();
const config = {
  ...defaultConfig(),
  userSpaceRoots: [home, "/Volumes/Workspace"]
};

test("allows normal user-space paths", () => {
  const policy = new MacAccessPolicy(config);
  const decision = policy.evaluatePath(join(home, "Downloads/report.pdf"), "read");
  assert.equal(decision.allow, true);
  assert.equal(decision.autoApprove, true);
});

test("rejects paths outside user-space roots", () => {
  const policy = new MacAccessPolicy(config);
  const decision = policy.evaluatePath("/etc/passwd", "read");
  assert.equal(decision.allow, false);
  assert.equal(decision.risk, "blocked");
});

test("prompts for protected secret paths", () => {
  const policy = new MacAccessPolicy(config);
  const decision = policy.evaluatePath(join(home, ".ssh/id_ed25519"), "read");
  assert.equal(decision.allow, true);
  assert.equal(decision.autoApprove, false);
});

test("prompts for destructive commands", () => {
  const policy = new MacAccessPolicy(config);
  const decision = policy.evaluateCommand(`rm -rf ${join(home, "Downloads/test")}`, home);
  assert.equal(decision.allow, true);
  assert.equal(decision.autoApprove, false);
});
