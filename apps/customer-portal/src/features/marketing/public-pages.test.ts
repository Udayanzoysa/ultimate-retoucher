import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";

/* What a visitor may read or press without signing in: the routes, the shared header and footer, the marketing pages and Downloads.
   Prices and installers come from the server. None of these files may hold one of its own. */
const src = join(import.meta.dirname, "..", "..");
const places = ["app", "components", "features/marketing", "features/resources"];
const pages = places.flatMap((place) => readdirSync(join(src, place), { recursive: true, encoding: "utf8" }).map((name) => join(src, place, name)))
  .filter((file) => /\.tsx?$/.test(file) && !file.endsWith(".test.ts"))
  .map((file): [name: string, text: string] => [relative(src, file).replaceAll("\\", "/"), readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")]);
const holding = (pattern: RegExp, from = pages) => from.filter(([, text]) => pattern.test(text)).map(([name]) => name);
const marketing = pages.filter(([name]) => name.startsWith("features/marketing/"));
const page = (name: string) => marketing.find(([file]) => file.endsWith(`/${name}`))![1];

test("the places that are watched are really read", () => {
  for (const name of ["app/help/page.tsx", "app/ultimate-retoucher/page.tsx", "components/public-layout.tsx", "features/marketing/PricingSection.tsx"]) {
    assert.ok(pages.some(([file]) => file === name), name);
  }
});

test("no public page holds a price of its own", () => {
  // components/money.ts writes the server’s amounts as "LKR …": the one place that may.
  assert.deepEqual(holding(/\b(LKR|Rs\.?)[\s"'`+]*[\d{$]|\b\d{1,3},\d{3}\b(?!\+)/), ["components/money.ts"]);
});

test("no public page offers a monthly subscription or a custom pack: the server sells neither", () => {
  assert.deepEqual(holding(/custom (credit )?pack|subscribe monthly|monthly (studio )?credits|billing cycle|\/ month|per month|pay monthly|active subscription/i), []);
});

test("no public page holds an installer address of its own", () => {
  assert.deepEqual(holding(/releases\/download|\.(exe|msi|dmg)\b/i), []);
  assert.deepEqual(holding(/https?:\/\//, marketing), []);
});

test("the price section shows the shop’s own list and sends every buyer to the shop", () => {
  const text = page("PricingSection.tsx");
  assert.match(text, /priceList\(await api<Product\[\]>\("\/products\/"/);
  for (const shown of ["{plan.price}", "{plan.perCredit}", "{extra.price}", "{extra.perCredit}"]) assert.ok(text.includes(shown), shown);
  assert.deepEqual([...text.matchAll(/href=("[^"]*"|\{[^}]*\})/g)].map((found) => found[1]), ['"/buy"', '"/buy"']);
});

test("prices that are already shown stay without an error when a later request fails", () => {
  assert.match(page("PricingSection.tsx"), /prices\.isError && !prices\.data/);
});

test("extra credits can be bought together with a plan, so the page does not ask for a plan first", () => {
  assert.equal(/plan first/i.test(page("PricingSection.tsx")), false);
});

test("both Windows buttons show what the published list says, and the page’s Download link still finds the first one", () => {
  const view = page("UltimateRetoucherView.tsx");
  assert.equal(view.match(/<WindowsDownload\b/g)?.length, 2);
  assert.match(view, /<WindowsDownload id="download"/);
  assert.match(view, /api<Download\[\]>\("\/downloads\/"/);
  assert.equal(view.match(/downloads=\{downloads\.data\}/g)?.length, 2);
  const button = page("WindowsDownload.tsx");
  assert.match(button, /windowsButton\(downloads\)/);
  assert.match(button, /\{button\.label\}/);
  assert.match(button, /href=\{button\.href\}/);
  assert.equal(/>[^<>{}]*Windows[^<>{}]*</.test(button), false);
});

test("the Windows button stays the same element when the list arrives, so the keyboard focus stays on it", () => {
  assert.equal(page("WindowsDownload.tsx").match(/<(a|Link)\s/g)?.length, 1);
});

test("the product page writes no version by hand, promises no Mac installer or free app, and shows no words of the Admin Console", () => {
  assert.equal(/\d\.\d\.\d|universal|intel\b|installers|admin/i.test(page("UltimateRetoucherView.tsx")), false);
  assert.equal(/no charge/i.test(page("subpages-data.ts")), false);
});

test("every word that the Help search proposes finds an answer", () => {
  const help = pages.find(([name]) => name === "app/help/page.tsx")![1];
  const answers = [...help.matchAll(/(?:question|answer):\s*"([^"]+)"/g)].map(([, text]) => text.toLowerCase());
  const search = page("HelpFaqClient.tsx");
  const proposed = [/Try searching for ([^<]+)\.</, /placeholder="Search ([^"]+)…"/].flatMap((words) => words.exec(search)![1].split(/, (?:or )?/));
  assert.ok(answers.length >= 10 && proposed.length >= 5, String([answers.length, proposed]));
  assert.deepEqual(proposed.filter((word) => !answers.some((text) => text.includes(word))), []);
});

test("every style a marketing page uses is in its stylesheet", () => {
  const missing = marketing.flatMap(([name, text]) => {
    const sheet = /from "\.\/([\w-]+\.module\.css)"/.exec(text)?.[1];
    if (!sheet || !existsSync(join(src, dirname(name), sheet))) return [];
    const rules = new Set([...readFileSync(join(src, dirname(name), sheet), "utf8").matchAll(/\.([A-Za-z][\w-]*)/g)].map((found) => found[1]));
    return [...text.matchAll(/\bstyles\.(\w+)/g)].map((found) => found[1]).filter((used) => !rules.has(used)).map((used) => `${name}: ${used}`);
  });
  assert.deepEqual(missing, []);
});
