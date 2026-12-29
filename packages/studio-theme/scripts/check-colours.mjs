// Usage: node check-colours.mjs <path>...
// Reports colours written outside the tokens in .css, .tsx, .ts and .html files.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const EXTENSIONS = new Set([".css", ".tsx", ".ts", ".html"]);
const SKIP_DIRS = new Set(["node_modules", "dist", ".next"]);
const PATTERNS = [
  /\brgba?\(/i,
  /\bhsla?\(/i,
  /(?<![\w#-])(white|black)(?![\w-])/i,
];

function* walk(path) {
  const info = statSync(path);
  if (info.isDirectory()) {
    for (const name of readdirSync(path)) {
      if (SKIP_DIRS.has(name)) continue;
      yield* walk(join(path, name));
    }
  } else if (EXTENSIONS.has(extname(path)) && !path.endsWith(".test.ts")) {
    yield path;
  }
}

function isColourHex(text) {
  // a hex colour has 3, 4, 6 or 8 digits; ids like #root, #abcde and entities like &#8217; are not colours
  for (const m of text.matchAll(/(?<!&)#([0-9a-fA-F]+)(?![\w-])/g)) {
    if ([3, 4, 6, 8].includes(m[1].length)) return true;
  }
  return false;
}

const paths = process.argv.slice(2);
if (paths.length === 0) {
  console.error("usage: check-colours.mjs <path>...");
  process.exit(2);
}

for (const p of paths) {
  if (!existsSync(p)) {
    console.error(`no such path: ${p}`);
    process.exit(2);
  }
}

const found = [];
for (const root of paths) {
  for (const file of walk(root)) {
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .forEach((line, i) => {
        if (line.includes("colour-ok:")) return;
        const hit = isColourHex(line) || PATTERNS.some((p) => p.test(line));
        if (hit) found.push(`${file}:${i + 1}: ${line.trim()}`);
      });
  }
}

if (found.length === 0) {
  console.log("0 colours outside the tokens");
} else {
  console.log(found.join("\n"));
  console.log(`${found.length} colours outside the tokens`);
  process.exit(1);
}
