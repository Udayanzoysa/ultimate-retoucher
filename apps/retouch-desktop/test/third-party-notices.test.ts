import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build as bundle } from "esbuild";
import { build as buildRenderer } from "vite";

type Bundle = { metafile: { inputs: object } };
type WindowFile = { type: "asset"; fileName: string } | { type: "chunk"; moduleIds: string[] };
type Notices = { thirdPartyNotices: (root: string, bundles: Bundle[], windowFiles: WindowFile[]) => string };
const { thirdPartyNotices } = await import(new URL("../scripts/third-party-notices.mjs", import.meta.url).href) as Notices;
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const INTER = "Inter (the font of the app)";
const PYYAML = "PyYAML 6.0.4 (in the image engine)";
const EXPAT = "expat 2.8.2 (in the image engine)";
const MPDECIMAL = "mpdecimal 4.0.0 (in the image engine)";
/** The texts that are not from an npm package, by their path from the repository's root. */
const TEXTS = {
  [INTER]: "packages/studio-theme/fonts/LICENSE.txt",
  [PYYAML]: "apps/retouch-desktop/scripts/PyYAML-6.0.4-LICENSE.txt",
  [EXPAT]: "apps/retouch-desktop/scripts/expat-2.8.2-LICENSE.txt",
  [MPDECIMAL]: "apps/retouch-desktop/scripts/mpdecimal-LICENSE.txt",
};

/** The notices as a list of parts: [name and version, text]. */
const parts = (notices: string) => notices.split(/^={80}\n/m).slice(1).reduce<[string, string][]>((all, piece, i) =>
  (i % 2 === 0 ? [...all, [piece.trim(), ""]] : [...all.slice(0, -1), [all.at(-1)![0], piece.trim()]]), []);
const plain = (path: string) => readFileSync(path, "utf8").replaceAll("\r\n", "\n").trim();
const inRepository = (path: string) => join(ROOT, "../..", path);

test("the notices hold the licence text of every npm package in the app, as it is installed, of its font, and of PyYAML, expat and mpdecimal", async () => {
  const bundled = (entry: string) =>
    bundle({ absWorkingDir: ROOT, entryPoints: [entry], bundle: true, platform: "node", external: ["electron"], outfile: "x.cjs", write: false, metafile: true, logLevel: "error" });
  const bundles = [await bundled("src/main/main.ts"), await bundled("src/preload/preload.ts")];
  const { output } = await buildRenderer({ configFile: join(ROOT, "vite.config.ts"), logLevel: "error", build: { write: false } }) as unknown as { output: WindowFile[] };
  const texts = new Map(parts(thirdPartyNotices(ROOT, bundles, output)));

  const require = createRequire(import.meta.url);
  const reactDom = require.resolve("react-dom/package.json");
  const installed = [require.resolve("react/package.json"), reactDom, createRequire(reactDom).resolve("scheduler/package.json"), require.resolve("vite/package.json")]
    .map((path) => ({ ...JSON.parse(readFileSync(path, "utf8")) as { name: string; version: string }, folder: dirname(path) }));
  // A new name here: is its licence one the app may ship with? Then add it, and to the list in e2e/packaged.mjs.
  assert.deepEqual([...texts.keys()], [INTER, PYYAML, EXPAT, MPDECIMAL, ...installed.map(({ name, version }) => `${name} ${version}`)]);
  for (const { name, version, folder } of installed.slice(0, 3)) assert.equal(texts.get(`${name} ${version}`), plain(join(folder, "LICENSE")), name);
  // Another font here needs its licence in the file, too.
  assert.deepEqual(output.flatMap((file) => (file.type === "asset" && /\.(woff2?|[ot]tf)$/.test(file.fileName) ? [file.fileName.replace(/^.*\/|-.*$/g, "")] : [])), ["InterVariable"]);
  // Of Vite only a helper is in the window: its own licence, without those of what the build tool holds.
  const vite = texts.get(`vite ${installed[3]!.version}`)!;
  assert.match(vite, /^# Vite core license\n[\s\S]*Copyright \(c\) 2019-present[\s\S]*OTHER DEALINGS IN THE\nSOFTWARE\.$/);
  assert.ok(plain(join(installed[3]!.folder, "LICENSE.md")).startsWith(vite));
});

test("the texts of the font, PyYAML, expat and mpdecimal are the ones they are published with", () => {
  const texts = new Map(parts(thirdPartyNotices(ROOT, [], [])));
  for (const [title, path] of Object.entries(TEXTS)) assert.equal(texts.get(title), plain(inRepository(path)), title);
  assert.match(texts.get(INTER)!, /^Copyright \(c\) 2016 The Inter Project Authors .*\n\nThis Font Software is licensed under the SIL Open Font License, Version 1\.1\./);
  const sum = (title: keyof typeof TEXTS) =>
    createHash("sha256").update(readFileSync(inRepository(TEXTS[title]), "utf8").replaceAll("\r\n", "\n")).digest("base64url");
  // The sum for licenses/LICENSE in the RECORD of pyyaml-6.0.4's wheel.
  assert.equal(sum(PYYAML), "jTko-dxEkP1jVwfLiOsmvXZBAqcoKVQwfT5RZ6V36KQ");
  // The sum of COPYING in the expat package (2.9.0) of Git for Windows; scripts/third-party-notices.mjs says why it is right for 2.8.2.
  assert.equal(sum(EXPAT), "MbFd6CqhmoRRVhaaF6VIi_WX5WGywxjRWe1YMTmyXoc");
  // As Python 3.14.7 gives it for the library in its `decimal` (Doc/html/license.html, libmpdec).
  assert.equal(sum(MPDECIMAL), "ZpUSr3IZ9YvgOjmHZtfJ2hGjs9-dPwXLdMXOyiXI2js");
  assert.match(texts.get(MPDECIMAL)!, /^Copyright \(c\) 2008-2020 Stefan Krah\. All rights reserved\.\n[\s\S]*2\. Redistributions in binary form[\s\S]*SUCH DAMAGE\.$/);
});

test("the first lines promise no licence that is not there", () => {
  const [head] = thirdPartyNotices(ROOT, [], []).split("=".repeat(80));
  assert.doesNotMatch(head!, /The licences of the image engine's other parts/);
  assert.match(head!, /Licences of other parts of the image engine are in the folder engine, under licenses\.\n\n$/);
});

test("the build stops when the text of the font, PyYAML, expat or mpdecimal is missing or empty", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "ur-notices-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = "apps/retouch-desktop/scripts/third-party-notices.mjs";
  for (const path of [script, ...Object.values(TEXTS)]) cpSync(inRepository(path), join(root, path), { recursive: true });
  const { thirdPartyNotices: notices } = await import(pathToFileURL(join(root, script)).href) as Notices;
  assert.deepEqual(parts(notices(root, [], [])).map(([title]) => title), [INTER, PYYAML, EXPAT, MPDECIMAL]);
  for (const path of Object.values(TEXTS)) {
    const file = join(root, path), text = readFileSync(file);
    writeFileSync(file, " \n");
    assert.throws(() => notices(root, [], []), /No licence text for/, path);
    rmSync(file);
    assert.throws(() => notices(root, [], []), /LICENSE\.txt/, path);
    writeFileSync(file, text);
  }
});

test("a bundled package with no licence text, or an empty one, stops the build; our own files need none", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ur-notices-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const add = (name: string, text?: string) => {
    const folder = join(root, "node_modules", name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "package.json"), JSON.stringify({ name, version: "1.2.3" }));
    if (text !== undefined) writeFileSync(join(folder, "LICENCE.txt"), text);
  };
  add("@scope/good", "Good\r\nlicence\r\n");
  add("bare");
  add("empty", " \n");
  const notices = (...inputs: string[]) => thirdPartyNotices(root, [{ metafile: { inputs: Object.fromEntries(inputs.map((path) => [path, {}])) } }], []);
  const own = ["src/main/main.ts", "../../packages/studio-theme/src/theme.ts"];
  assert.deepEqual(parts(notices(...own, "node_modules/@scope/good/lib/a.js", "node_modules/@scope/good/b.js")).slice(0, 1), [["@scope/good 1.2.3", "Good\nlicence"]]);
  assert.equal(parts(notices(...own)).length, Object.keys(TEXTS).length);
  for (const name of ["bare", "empty"]) assert.throws(() => notices(...own, `node_modules/${name}/index.js`), new RegExp(`No licence text for ${name} 1\\.2\\.3`));
});
