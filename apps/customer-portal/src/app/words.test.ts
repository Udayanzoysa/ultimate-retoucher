import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { costWords } from "../features/studio/panel/sections.ts";

const srcDir = join(import.meta.dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (!/\.tsx?$/.test(entry.name) || entry.name.endsWith(".test.ts")) return [];
    return [path];
  });
}

function offending(files: string[], bad: (line: string) => boolean): string[] {
  return files.flatMap((file) =>
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .flatMap((line, index) => (bad(line) ? [`${relative(srcDir, file).replaceAll("\\", "/")}:${index + 1}`] : [])),
  );
}

const read = (file: string) => readFileSync(join(srcDir, file), "utf8");
const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

test("no page says Founders", () => {
  const found = offending(sourceFiles(srcDir), (line) => /Founders/.test(line) && !line.includes("github.com"));
  assert.deepEqual(found, []);
});

test("the tools page is called Tools", () => {
  const files = [join(srcDir, "app"), join(srcDir, "components")].flatMap(sourceFiles);
  const found = offending(files, (line) => line.includes("Editing tools"));
  assert.deepEqual(found, []);
});

function stringsAndText(line: string): string[] {
  if (/^\s*(import|export)\b.*\bfrom\b/.test(line) || /^\s*import\s+["']/.test(line)) return [];
  const quoted = line.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g) ?? [];
  const jsx = [...line.matchAll(/>([^<>{}]+)(?=<)/g)].map((match) => match[1]);
  const jsxEnd = [...line.matchAll(/>([^<>{}]+)$/g)].map((match) => match[1]);
  return [...quoted, ...jsx, ...jsxEnd];
}

test("no page says token", () => {
  const found = offending(sourceFiles(srcDir), (line) => stringsAndText(line).some((text) => /\btokens?\b/i.test(text)));
  assert.deepEqual(found, []);
});

// Visible text only: string literals and JSX text. Import lines are skipped, so package names are not checked.
// Links to github.com are addresses, not words.
function visibleText(line: string): string[] {
  return stringsAndText(line).filter((text) => !text.includes("github.com"));
}

test("every page names Ultimate Retoucher correctly", () => {
  const found = offending(sourceFiles(srcDir), (line) =>
    visibleText(line).some(
      (text) =>
        /Founders/.test(text) ||
        [...text.matchAll(/ultimate[ \u00a0]+retoucher/gi)].some((match) => match[0] !== "Ultimate Retoucher"),
    ),
  );
  assert.deepEqual(found, []);
});

// A straight apostrophe between two letters (don't), or an escaped one (don\'t), inside a string or JSX text.
// The quote marks that wrap a string are not inside it, so code such as imports and attribute values is not caught.
const straightApostrophe = /[A-Za-z]\\?'[A-Za-z]/;

test("the billing words are written Simulated billing", () => {
  const found = offending(sourceFiles(srcDir), (line) =>
    visibleText(line).some((text) => [...text.matchAll(/simulated[ \u00a0]+billing/gi)].some((match) => match[0] !== "Simulated billing")),
  );
  assert.deepEqual(found, []);
});

test("a price of 0 is written No charge", () => {
  assert.equal(costWords(0), "No charge");
  const found = offending(sourceFiles(srcDir), (line) => visibleText(line).some((text) => /(^|[^\d,.$])0 credits?\b/.test(text)));
  assert.deepEqual(found, []);
});

test("credit numbers outside the quote, job and batch views carry the billing note", () => {
  const places: [place: string, file: string, shown: RegExp][] = [
    ["the balance in the top bar", "components/customer-shell.tsx", /\{creditCount\(current\.available\)\}\s*<BillingNote \/>/],
    ["the balance on the Credits page", "features/credits/credits.tsx", /"credits"\} available<\/span>\s*<BillingNote \/>/],
    ["the editing rates", "features/credits/credits.tsx", /<Panel title="Editing rates">\s*<BillingNote \/>/],
    ["the dashboard’s balance", "features/dashboard/dashboard.tsx", /\{creditCount\(balance\.data\.available\)\}<\/strong>\s*<BillingNote \/>/],
    ["each tool’s price", "features/studio/workspace.tsx", /costNote=\{priceNote\(tool\.creditCost, capabilities\.data\)\}/],
    ["the price under a tool’s name", "features/studio/panel/panel-section.tsx", /\{costNote && <small>\{costNote\}<\/small>\}/],
    ["the old confirm dialog", "features/studio/workspace.tsx", /Cost: \{costWords\(review\.creditCost\)\}[^\n]*<BillingNote \/>/],
  ];
  const missing = places.filter(([, file, shown]) => !shown.test(readFileSync(join(srcDir, file), "utf8"))).map(([place]) => place);
  assert.deepEqual(missing, []);
});

test("visible text uses the typographic apostrophe", () => {
  const found = offending(sourceFiles(srcDir), (line) => visibleText(line).some((text) => straightApostrophe.test(text)));
  assert.deepEqual(found, []);
});

test("an empty list of jobs or edits speaks of single photos only and links to the batches", () => {
  const lists: [file: string, heading: string, old: string][] = [
    ["features/studio/gallery.tsx", "No single-photo jobs yet", "No jobs yet"],
    ["features/history/history.tsx", "No single-photo edits yet", "No edits yet"],
  ];
  for (const [file, heading, old] of lists) {
    const source = readFileSync(join(srcDir, file), "utf8");
    assert.ok(source.includes(heading), `${file} says “${heading}”`);
    assert.ok(!source.includes(old), `${file} no longer says “${old}”`);
    assert.match(source, /<Link [^>]*href="\/workspace\/batch">Photos of your batches are on the Batches page\.<\/Link>/, file);
  }
});

test("processing is called Standard or Premium; the processor is named only where its use is disclosed", () => {
  // The disclosure and its mapping of the server's sentences, and the Help answer on where photos are processed.
  const disclosed = ["features/studio/engine/capabilities.ts", "app/help/page.tsx"];
  // Fixtures hold the server's own answers, which the page rewords before showing them.
  const files = sourceFiles(srcDir).map((file) => [file, relative(srcDir, file).replaceAll("\\", "/")])
    .filter(([, path]) => !disclosed.includes(path) && !path.includes("/fixtures/")).map(([file]) => file);
  const found = offending(files, (line) => visibleText(line).some((text) =>
    /Retouch4me/.test(text) || /Ultimate Retoucher (processing|engine)/.test(text) || /Cloud Retouch\b/.test(text) && !/=== "Cloud Retouch"/.test(line)));
  assert.deepEqual(found, []);
  for (const file of disclosed) assert.match(readFileSync(join(srcDir, file), "utf8"), /third-party processor/, file);
});

test("a paid Premium start is confirmed under the disclosure and the quoted credits", () => {
  const quote = readFileSync(join(srcDir, "features/studio/selection/quote-dialog.tsx"), "utf8");
  assert.match(quote, /\{engineLine\(quote\.engine\)\}/);
  assert.match(quote, /quoteCostLine\(quote\)/);
  const single = readFileSync(join(srcDir, "features/studio/workspace.tsx"), "utf8");
  assert.match(single, /review\?\.cloud && <p className=\{styles\.disclosure\}>[^\n]*\{premiumDisclosure\}/);
});

test("choosing a mode or opening a tool only changes the draft; one place asks for a price", () => {
  const section = read("features/studio/selection/selection-section.tsx");
  assert.match(section, /onChange=\{\((\w+)\) => onChange\(setEngine\(draft, capabilities, \1\)\)\}/);
  assert.equal(count(section, /\bsetEngine\(/g), 1);
  assert.equal(count(section, /\btoggleTool\(/g), 1);
  assert.equal(count(section, /\bonReview\(/g), 1);
  const single = read("features/studio/workspace.tsx");
  assert.match(single, /onChange=\{\((\w+)\) => \{\s*setSelectionDraft\(\1\);\s*retouch\.clearProblem\(\);\s*\}\}/);
  assert.equal(count(single, /\bsetSelectionDraft\(/g), 1);
  assert.equal(count(single, /\bretouch\.ask\(/g), 1);
  assert.equal(count(read("features/studio/batch/batch-new.tsx"), /\bsetDraft\(/g), 1);
});

test("the Retouch panel does not show the Premium disclosure before the customer confirms", () => {
  assert.doesNotMatch(read("features/studio/selection/selection-section.tsx"), /\b(engineLine|premiumDisclosure|premiumProcessor)\b/);
});

test("the tool rail cannot change the draft", () => {
  assert.doesNotMatch(read("features/studio/rail/tool-rail.tsx"), /\b(toggleTool|setValue|setEngine|resetTool|selectionRequest)\b/);
});
