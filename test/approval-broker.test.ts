import test from "node:test";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { defaultConfig } from "../src/config.js";
import { MacAccessPolicy } from "../src/mac-access-policy.js";
import { ApprovalBroker } from "../src/approval-broker.js";

class FakeCodex {
  responses: Array<{ id: string | number; result: unknown }> = [];
  respond(id: string | number, result: unknown) {
    this.responses.push({ id, result });
  }
  respondError() {}
}

test("auto-approves safe command approvals", async () => {
  const cwd = homedir();
  const fake = new FakeCodex();
  const broker = new ApprovalBroker(new MacAccessPolicy(defaultConfig()), fake as any);
  await broker.handleServerRequest({
    jsonrpc: "2.0",
    id: 1,
    method: "item/commandExecution/requestApproval",
    params: { command: "ls -la", cwd }
  });
  assert.deepEqual(fake.responses[0], { id: 1, result: { decision: "accept" } });
  assert.equal(broker.listPending().length, 0);
});

test("queues sensitive command approvals", async () => {
  const cwd = homedir();
  const fake = new FakeCodex();
  const broker = new ApprovalBroker(new MacAccessPolicy(defaultConfig()), fake as any);
  await broker.handleServerRequest({
    jsonrpc: "2.0",
    id: 2,
    method: "item/commandExecution/requestApproval",
    params: { command: `rm -rf ${join(cwd, "Downloads/x")}`, cwd }
  });
  assert.equal(fake.responses.length, 0);
  assert.equal(broker.listPending().length, 1);
});

test("cancelAll declines pending approvals", async () => {
  const fake = new FakeCodex();
  const broker = new ApprovalBroker(new MacAccessPolicy(defaultConfig()), fake as any);
  await broker.handleServerRequest({
    jsonrpc: "2.0",
    id: 3,
    method: "mcpServer/elicitation/request",
    params: { message: "Need input" }
  });

  assert.equal(broker.cancelAll(), 1);
  assert.equal(broker.listPending().length, 0);
  assert.deepEqual(fake.responses[0], {
    id: 3,
    result: { action: "decline", content: null, _meta: null }
  });
});
