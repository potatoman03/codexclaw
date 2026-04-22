import { cpSync, mkdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const codex = process.env.CODEXCLAW_CODEX_BINARY || "/Applications/Codex.app/Contents/Resources/codex";
const tsOut = "src/generated/app-server-ts";
const schemaOut = "src/generated/app-server-schema";
const tmpRoot = mkdtempSync(join(tmpdir(), "codexclaw-protocol-"));
const tmpTsOut = join(tmpRoot, "app-server-ts");
const tmpSchemaOut = join(tmpRoot, "app-server-schema");

rmSync("src/generated", { recursive: true, force: true });
mkdirSync(tsOut, { recursive: true });
mkdirSync(schemaOut, { recursive: true });

for (const [kind, out] of [
  ["generate-ts", tmpTsOut],
  ["generate-json-schema", tmpSchemaOut]
]) {
  mkdirSync(out, { recursive: true });
  const result = spawnSync(codex, ["app-server", kind, "--out", out], { encoding: "utf8" });
  if (result.status !== 0) {
    console.error(result.stdout);
    console.error(result.stderr);
    process.exit(result.status ?? 1);
  }
}

cpSync(tmpTsOut, tsOut, {
  recursive: true,
  filter: (source) => !source.split("/").some((part) => part.startsWith("._"))
});
cpSync(tmpSchemaOut, schemaOut, {
  recursive: true,
  filter: (source) => !source.split("/").some((part) => part.startsWith("._"))
});
rmSync(tmpRoot, { recursive: true, force: true });

console.log(`Generated Codex app-server protocol into src/generated`);
