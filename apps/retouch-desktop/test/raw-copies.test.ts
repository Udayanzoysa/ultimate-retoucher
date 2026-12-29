import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Library } from "../src/main/library.ts";
import { RawCopies } from "../src/main/raw-copies.ts";
import { sweepOpened } from "../src/main/urxm-open.ts";

type World = { dir: string; cacheDir: string; library: Library; logs: unknown[][]; ids: string[] };

/** `count` RAW photos, each with a cache folder holding its working copy, its record and a screen copy. */
function setup(count: number, run: (w: World) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ur-raw-copies-"));
    const library = new Library(join(dir, "sessions.sqlite"));
    try {
      const cacheDir = join(dir, "cache");
      const sessionId = library.addSession("S", "folder").id;
      const ids: string[] = [];
      for (let i = 0; i < count; i++) {
        const path = join(dir, `IMG_${i}.CR3`);
        writeFileSync(path, "raw");
        const row = library.addPhoto(sessionId, path, `IMG_${i}.CR3`);
        const folder = join(cacheDir, row.id);
        mkdirSync(folder, { recursive: true });
        for (const name of ["developed.tif", "developed.json", "screen.jpg"]) writeFileSync(join(folder, name), name);
        ids.push(row.id);
      }
      await run({ dir, cacheDir, library, logs: [], ids });
    } finally {
      library.close();
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

const files = (w: World, id: string) => readdirSync(join(w.cacheDir, id)).sort();

test("remember keeps the 20 most recent working copies", setup(21, async (w) => {
  const copies = new RawCopies({ library: w.library, cacheDir: w.cacheDir, log: (...a) => w.logs.push(a) });
  for (const id of w.ids) await copies.remember(id);
  assert.deepEqual(files(w, w.ids[0]!), ["developed.json", "screen.jpg"]);
  for (const id of w.ids.slice(1)) assert.deepEqual(files(w, id), ["developed.json", "developed.tif", "screen.jpg"]);
  assert.deepEqual(JSON.parse(w.library.setting("rawRecent")!), w.ids.slice(1).reverse());
  assert.ok(existsSync(join(w.dir, "IMG_0.CR3")), "the RAW itself stays");
  assert.deepEqual(w.logs, []);
}));

test("remember with keep 2: the order follows use, a copy already gone is no error, a saved id that is not a UUID makes no path", setup(4, async (w) => {
  const [a, b, c, d] = w.ids as [string, string, string, string];
  const copies = new RawCopies({ library: w.library, cacheDir: w.cacheDir, keep: 2, log: (...a) => w.logs.push(a) });
  await copies.remember(a);
  await copies.remember(b);
  await copies.remember(a); // a is first again: b falls off next
  assert.deepEqual(JSON.parse(w.library.setting("rawRecent")!), [a, b]);
  await copies.remember(c);
  assert.deepEqual(JSON.parse(w.library.setting("rawRecent")!), [c, a]);
  assert.deepEqual(files(w, b), ["developed.json", "screen.jpg"]);
  assert.deepEqual(files(w, a), ["developed.json", "developed.tif", "screen.jpg"]);
  // A copy the cache already lost, and a list someone broke: neither is an error, and no path is made from "..".
  rmSync(join(w.cacheDir, a, "developed.tif"));
  const outside = join(w.cacheDir, "..", "developed.tif");
  writeFileSync(outside, "not ours");
  w.library.setSetting("rawRecent", JSON.stringify([c, a, "..", 7]));
  await copies.remember(d);
  assert.deepEqual(JSON.parse(w.library.setting("rawRecent")!), [d, c]);
  assert.ok(existsSync(outside), "a saved id that is not a UUID deletes nothing");
  assert.deepEqual(files(w, c), ["developed.json", "developed.tif", "screen.jpg"]);
  assert.deepEqual(w.logs, []);
  w.library.setSetting("rawRecent", "not json");
  await copies.remember(b);
  assert.deepEqual(JSON.parse(w.library.setting("rawRecent")!), [b]);
}));

test("the pinned photo keeps its working copy when it falls off the end", setup(3, async (w) => {
  const [a, b, c] = w.ids as [string, string, string];
  let pinned: string | null = a;
  const copies = new RawCopies({ library: w.library, cacheDir: w.cacheDir, keep: 1, pinned: () => pinned, log: (...x) => w.logs.push(x) });
  await copies.remember(a);
  await copies.remember(b); // a falls off, but it is open in the tools
  assert.deepEqual(JSON.parse(w.library.setting("rawRecent")!), [b]);
  assert.deepEqual(files(w, a), ["developed.json", "developed.tif", "screen.jpg"]);
  pinned = c;
  await copies.remember(c); // b falls off and is not pinned
  assert.deepEqual(files(w, b), ["developed.json", "screen.jpg"]);
  assert.deepEqual(files(w, c), ["developed.json", "developed.tif", "screen.jpg"]);
  assert.deepEqual(w.logs, []);
}));

test("kept gives the saved ids, and none when the list is missing or broken", setup(2, async (w) => {
  const copies = new RawCopies({ library: w.library, cacheDir: w.cacheDir });
  assert.deepEqual(copies.kept(), new Set());
  for (const id of w.ids) await copies.remember(id);
  assert.deepEqual(copies.kept(), new Set(w.ids));
  w.library.setSetting("rawRecent", "not json");
  assert.deepEqual(copies.kept(), new Set());
}));

test("kept leaves out an id that is not a photo of the library, so the sweep deletes that photo's opened TIFF", setup(2, async (w) => {
  const [a, b] = w.ids as [string, string];
  for (const id of w.ids) for (const name of ["opened.tif", "opened.json"]) writeFileSync(join(w.cacheDir, id, name), name);
  const other = w.library.addSession("Other", "folder").id;
  const c = w.library.addPhoto(other, join(w.dir, "C.urxm"), "C.urxm").id;
  mkdirSync(join(w.cacheDir, c));
  writeFileSync(join(w.cacheDir, c, "opened.tif"), "plaintext");
  w.library.setSetting("rawRecent", JSON.stringify([a, b, c]));
  const copies = new RawCopies({ library: w.library, cacheDir: w.cacheDir });
  w.library.removeSession(other);
  assert.deepEqual(copies.kept(), new Set([a, b]));
  await sweepOpened(w.cacheDir, copies.kept());
  assert.deepEqual(files(w, c), []);
  assert.deepEqual(files(w, a), ["developed.json", "developed.tif", "opened.json", "opened.tif", "screen.jpg"]);
}));

test("forget takes ids off the saved list, in turn with remember, and touches no file", setup(3, async (w) => {
  const [a, b, c] = w.ids as [string, string, string];
  const copies = new RawCopies({ library: w.library, cacheDir: w.cacheDir });
  await copies.remember(a);
  await Promise.all([copies.remember(b), copies.forget([a, b]), copies.remember(c)]);
  assert.deepEqual(JSON.parse(w.library.setting("rawRecent")!), [c]);
  for (const id of w.ids) assert.deepEqual(files(w, id), ["developed.json", "developed.tif", "screen.jpg"]);
}));
