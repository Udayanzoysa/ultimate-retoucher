import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/sync.mjs", import.meta.url));
const frontend = fileURLToPath(new URL("../../..", import.meta.url));

for (const app of ["desktop", "admin", "customer"]) {
  test(`the ${app} copies of the shared files match the shared folder`, () => {
    const r = spawnSync(process.execPath, [script, "--root", frontend, "--check", app], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
}
