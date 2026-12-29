import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/sync.mjs", import.meta.url));

function run(root: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [script, "--root", root, ...args], { encoding: "utf8" });
  return { status: r.status, out: r.stdout + r.stderr };
}

const DESTINATIONS: Record<string, string[]> = {
  desktop: [
    "apps/retouch-desktop/src/renderer/public/theme-init.js",
    "apps/retouch-desktop/src/renderer/public/brand/ur-retouch-64.png",
    "apps/retouch-desktop/src/renderer/public/brand/ur-retouch-256.png",
    "apps/retouch-desktop/build/icon.png",
  ],
  admin: [
    "apps/admin-portal/public/assets/theme-init.js",
    "apps/admin-portal/public/assets/brand/ur-panel-64.png",
    "apps/admin-portal/public/assets/brand/ur-panel-256.png",
  ],
  customer: [
    "apps/customer-portal/public/theme-init.js",
    "apps/customer-portal/public/brand/ur-retouch-64.png",
    "apps/customer-portal/public/brand/ur-retouch-256.png",
    "apps/customer-portal/src/app/icon.png",
    "apps/customer-portal/src/app/apple-icon.png",
  ],
};

test("--check reports a missing file, then a changed file, and passes after a sync", () => {
  const root = mkdtempSync(join(tmpdir(), "ur-sync-"));
  try {
    let r = run(root, "--check", "admin");
    assert.equal(r.status, 1);
    for (const d of DESTINATIONS.admin) assert.ok(r.out.includes(d), `lists ${d}`);

    r = run(root, "admin");
    assert.equal(r.status, 0, r.out);
    for (const d of DESTINATIONS.admin) assert.ok(existsSync(join(root, d)), d);

    r = run(root, "--check", "admin");
    assert.equal(r.status, 0, r.out);

    const changed = join(root, DESTINATIONS.admin[0]);
    writeFileSync(changed, readFileSync(changed, "utf8") + "// edited\n");
    r = run(root, "--check", "admin");
    assert.equal(r.status, 1);
    assert.ok(r.out.includes(DESTINATIONS.admin[0]));
    assert.ok(!r.out.includes(DESTINATIONS.admin[1]));

    r = run(root, "admin");
    assert.equal(r.status, 0, r.out);
    assert.equal(run(root, "--check", "admin").status, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("every app copies to its destinations and --check without an app covers all three", () => {
  const root = mkdtempSync(join(tmpdir(), "ur-sync-"));
  try {
    assert.equal(run(root, "--check").status, 1);
    for (const app of ["desktop", "admin", "customer"]) {
      assert.equal(run(root, app).status, 0);
      for (const d of DESTINATIONS[app]) assert.ok(existsSync(join(root, d)), d);
    }
    assert.equal(run(root, "--check").status, 0);
    rmSync(join(root, DESTINATIONS.customer[3]));
    const r = run(root, "--check");
    assert.equal(r.status, 1);
    assert.ok(r.out.includes(DESTINATIONS.customer[3]));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unknown app is refused", () => {
  const root = mkdtempSync(join(tmpdir(), "ur-sync-"));
  try {
    assert.equal(run(root, "toaster").status, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
