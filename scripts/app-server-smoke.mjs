import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";

const codex = process.env.CODEXCLAW_CODEX_BINARY || "/Applications/Codex.app/Contents/Resources/codex";
const port = randomInt(46000, 55000);
const url = `ws://127.0.0.1:${port}`;
const proc = spawn(codex, ["app-server", "--listen", url], {
  stdio: ["ignore", "pipe", "pipe"]
});

let nextId = 1;
const pending = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const ws = new WebSocket(url);
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("timeout")), 1000);
        ws.addEventListener("open", () => {
          clearTimeout(t);
          resolve();
        });
        ws.addEventListener("error", reject);
      });
      ws.addEventListener("message", (event) => {
        const msg = JSON.parse(event.data);
        if (msg.id && pending.has(msg.id)) {
          const { resolve, reject } = pending.get(msg.id);
          pending.delete(msg.id);
          msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
        }
      });
      return ws;
    } catch {
      await sleep(200);
    }
  }
  throw new Error("Could not connect to app-server");
}

function request(ws, method, params, timeoutMs = 30_000) {
  const id = nextId++;
  ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} timed out`));
    }, timeoutMs);
    pending.set(id, {
      resolve: (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timeout);
        reject(error);
      }
    });
  });
}

let ws;
let failed = false;
try {
  ws = await connect();
  const init = await request(ws, "initialize", {
    clientInfo: { name: "codexclaw-smoke", version: "0.1.0" },
    capabilities: { experimentalApi: true, optOutNotificationMethods: [] }
  });
  console.log("initialize ok", init.platformOs, init.userAgent);
  await request(ws, "thread/list", { limit: 1, archived: false });
  console.log("thread/list ok");
  await request(ws, "plugin/list", {});
  console.log("plugin/list ok");
  await request(ws, "skills/list", {});
  console.log("skills/list ok");
  await request(ws, "app/list", {});
  console.log("app/list ok");
  try {
    await request(ws, "mcpServerStatus/list", {}, 5000);
    console.log("mcpServerStatus/list ok");
  } catch (error) {
    console.log("mcpServerStatus/list skipped:", error.message);
  }
  ws.close();
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  try {
    ws?.close();
  } catch {}
  proc.kill();
  setTimeout(() => process.exit(failed ? 1 : 0), 200);
}
