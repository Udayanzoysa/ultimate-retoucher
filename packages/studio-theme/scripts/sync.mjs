// Usage: node sync.mjs [--root DIR] <desktop|admin|customer>
//        node sync.mjs [--root DIR] --check [app]
// Copies shared files into an app, or checks that the copies are current.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const theme = resolve(here, "..");

const TABLE = {
  desktop: [
    ["theme-init.js", "apps/retouch-desktop/src/renderer/public/theme-init.js"],
    ["brand/ur-retouch-64.png", "apps/retouch-desktop/src/renderer/public/brand/ur-retouch-64.png"],
    ["brand/ur-retouch-256.png", "apps/retouch-desktop/src/renderer/public/brand/ur-retouch-256.png"],
    ["brand/ur-retouch-1024.png", "apps/retouch-desktop/build/icon.png"],
  ],
  admin: [
    ["theme-init.js", "apps/admin-portal/public/assets/theme-init.js"],
    ["brand/ur-panel-64.png", "apps/admin-portal/public/assets/brand/ur-panel-64.png"],
    ["brand/ur-panel-256.png", "apps/admin-portal/public/assets/brand/ur-panel-256.png"],
  ],
  customer: [
    ["theme-init.js", "apps/customer-portal/public/theme-init.js"],
    ["brand/ur-retouch-64.png", "apps/customer-portal/public/brand/ur-retouch-64.png"],
    ["brand/ur-retouch-256.png", "apps/customer-portal/public/brand/ur-retouch-256.png"],
    ["brand/ur-retouch-256.png", "apps/customer-portal/src/app/icon.png"],
    ["brand/ur-retouch-180.png", "apps/customer-portal/src/app/apple-icon.png"],
  ],
};

const args = process.argv.slice(2);
let root = resolve(theme, "..", "..");
let check = false;
let app;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--root") root = resolve(args[++i] ?? "");
  else if (args[i] === "--check") check = true;
  else app = args[i];
}

const apps = app ? [app] : check ? Object.keys(TABLE) : [];
if (apps.length === 0 || apps.some((a) => !(a in TABLE))) {
  console.error("usage: sync.mjs [--root DIR] <desktop|admin|customer>\n       sync.mjs [--root DIR] --check [app]");
  process.exit(2);
}

const same = (a, b) => existsSync(b) && readFileSync(a).equals(readFileSync(b));
let bad = 0;
for (const name of apps) {
  for (const [from, to] of TABLE[name]) {
    const source = join(theme, from);
    const dest = join(root, to);
    if (check) {
      if (!same(source, dest)) {
        console.log(`${existsSync(dest) ? "differs" : "missing"}: ${to}`);
        bad++;
      }
    } else {
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(source, dest);
      console.log(`copied ${from} -> ${to}`);
    }
  }
}
if (check) {
  if (bad > 0) {
    console.log(`${bad} copies out of date`);
    process.exit(1);
  }
  console.log("all copies current");
}
