import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/check-colours.mjs", import.meta.url));

function check(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "ur-colours-"));
  try {
    for (const [name, text] of Object.entries(files)) {
      const full = join(dir, name);
      mkdirSync(join(full, ".."), { recursive: true });
      writeFileSync(full, text);
    }
    const r = spawnSync(process.execPath, [script, dir], { encoding: "utf8" });
    return { status: r.status, out: r.stdout, err: r.stderr, dir };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a hex colour is reported with file:line", () => {
  const r = check({ "a.css": "a {\n  color: #fff;\n}\n" });
  assert.equal(r.status, 1);
  assert.match(r.out, /a\.css:2/);
});

test("rgb() is reported", () => {
  const r = check({ "b.css": "a { color: rgb(1 2 3); }\n" });
  assert.equal(r.status, 1);
  assert.match(r.out, /b\.css:1/);
});

test("the word white is reported", () => {
  const r = check({ "c.css": "a { color: white; }\n" });
  assert.equal(r.status, 1);
  assert.match(r.out, /c\.css:1/);
});

test("hsl, rgba, black and 8-digit hex are reported", () => {
  for (const line of ["x: hsl(1 2% 3%);", "x: rgba(0,0,0,.5);", "x: black;", "x: #11223344;", "x: #abcd;"]) {
    assert.equal(check({ "d.css": line + "\n" }).status, 1, line);
  }
});

test("tsx, ts and html files are scanned", () => {
  assert.equal(check({ "e.tsx": 'const a = { color: "#123456" };\n' }).status, 1);
  assert.equal(check({ "e.ts": 'const a = "rgb(1,2,3)";\n' }).status, 1);
  assert.equal(check({ "e.html": '<p style="color: white">x</p>\n' }).status, 1);
});

test("tokens, color-mix, ids and colour-ok lines are accepted", () => {
  const r = check({
    "ok.css": [
      "a { color: var(--color-text); }",
      "b { background: color-mix(in srgb, var(--color-accent) 12%, var(--color-surface)); }",
      "c { color: transparent; border-color: currentColor; color: inherit; }",
      "d { color: #fff; } /* colour-ok: brand mark */",
    ].join("\n"),
    "ok.tsx": 'const el = document.querySelector("#root");\nconst t = "#root";\n',
  });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /0 colours outside the tokens/);
});

test("node_modules, dist, .next and test files are skipped", () => {
  const r = check({
    "node_modules/x/a.css": "a{color:#fff}\n",
    "dist/a.css": "a{color:#fff}\n",
    ".next/a.css": "a{color:#fff}\n",
    "thing.test.ts": 'const a = "#fff";\n',
  });
  assert.equal(r.status, 0, r.out);
});

test("HTML entities are not colours but #fff still is", () => {
  assert.equal(check({ "f.html": "<p>don&#8217;t &#169; 2026</p>\n" }).status, 0);
  assert.equal(check({ "f.html": "<p>don&#8217;t</p>\n<p style=\"color:#fff\">x</p>\n" }).status, 1);
});

test("a path that does not exist gives a message and exit 2, not a stack trace", () => {
  const r = spawnSync(process.execPath, [script, join(tmpdir(), "ur-no-such-path-xyz")], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no such path/);
  assert.doesNotMatch(r.stderr, /at .*\(/);
});

test("a link anchor such as /credits#add-tokens is not a colour", () => {
  const r = check({ "g.tsx": 'const a = <a href="/credits#add-tokens">x</a>;\n' });
  assert.equal(r.status, 0, r.out);
});
