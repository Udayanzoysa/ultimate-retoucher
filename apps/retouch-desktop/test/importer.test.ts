import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import type { DevelopResult, EngineLike, IngestResult, InspectRawResult, RequestOptions } from "../src/main/engine.ts";
import { RetouchError, toResult } from "../src/main/errors.ts";
import { classify, Importer, listFolder, sha256Of } from "../src/main/importer.ts";
import { rawNeutralArgs } from "../src/main/ipc-args.ts";
import type { RetouchBridge } from "../src/shared/contract.ts";
import { Library, rawOf } from "../src/main/library.ts";
import { appliedRawForExport, rawWorkspaceOf } from "../src/main/raw-workspace.ts";
import { screenOf } from "../src/main/sources.ts";
import { encryptFile } from "../src/main/urxm.ts";
import { DEFAULT_RECIPE, NOTHING_REPORTED, RECIPE_KEY, type RawRecipe, type RawSettings } from "../src/shared/raw.ts";
import { DEFAULT_RETOUCH, readRetouch } from "../src/shared/retouch.ts";

const MISSING = "The original isn’t where it was. Use Find… to show where it is now.";

type Call = {
  cmd: string; args: { path: string; cacheDir: string; recipe?: RawRecipe; keep?: boolean; x?: number; y?: number }; priority?: string; dropOnly?: boolean; signal?: AbortSignal;
};

/**
 * An engine that "reads" any file: facts come from the file's own bytes. `fail` can make chosen files fail, `failDevelop`
 * the next develop. While `hold` is set a develop waits for it before answering; an abort while it waits drops it.
 */
class StubEngine implements EngineLike {
  calls: Call[] = [];
  fail = new Map<string, Error>();
  failDevelop: Error | null = null;
  onRequest: ((call: Call) => void) | null = null;
  hold: Promise<void> | null = null;
  /** What a develop reports beside its files: the numbers a version 1 recipe gets are in `upgrade`. */
  report: Pick<DevelopResult, "wb" | "asShot" | "profileUsed" | "profileFallback"> = {
    wb: { temp: 5648, tint: 2, source: "camera" }, asShot: { temp: 5122, tint: -3 }, profileUsed: "neutral", profileFallback: false,
  };
  upgrade = { exposure: 1.6 };
  /** The recipe a develop answers with, when it is not the one it was sent. */
  answerRecipe: RawRecipe | null = null;
  failForget: Error | null = null;
  neutral: unknown = { temp: 4800, tint: 6, source: "camera" };
  /** The recipes of the develops that were answered, in order. */
  answered: RawRecipe[] = [];
  replies: Promise<unknown>[] = [];

  request<T>(cmd: string, args: object, options?: RequestOptions): Promise<T> {
    const reply = this.answer<T>(cmd, args, options);
    this.replies.push(reply.catch(() => undefined));
    return reply;
  }

  /** Holds every develop until the returned function is called. */
  holdDevelops(): () => void {
    let release = () => {};
    this.hold = new Promise<void>((resolve) => { release = resolve; });
    return () => {
      this.hold = null;
      release();
    };
  }

  private async answer<T>(cmd: string, args: object, options?: RequestOptions): Promise<T> {
    const call: Call = { cmd, args: args as Call["args"], priority: options?.priority, dropOnly: options?.dropOnly, signal: options?.signal };
    this.calls.push(call);
    this.onRequest?.(call);
    if (cmd === "forgetRaw") {
      if (this.failForget) throw this.failForget;
      return {} as T;
    }
    const error = this.fail.get(basename(call.args.path));
    if (error) throw error;
    if (cmd === "neutralPoint") return this.neutral as T;
    const bytes = readFileSync(call.args.path);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (cmd === "inspectRaw") {
      const provisional = !basename(call.args.path).includes("nopreview");
      const result: InspectRawResult = {
        format: "raw", camera: CAMERA, profiles: PROFILES, width: 188, height: 248, bits: 16, profile: "ProPhoto RGB",
        sha256, size: bytes.length, hasPreview: provisional, provisional,
        ...(provisional ? { screen: join(call.args.cacheDir, "screen.jpg"), thumb: join(call.args.cacheDir, "thumb.jpg") } : {}),
      };
      return result as T;
    }
    if (cmd === "develop") {
      const signal = options?.signal;
      if (signal?.aborted) throw new RetouchError("cancelled", "Cancelled.");
      if (this.hold) {
        const hold = this.hold;
        await new Promise<void>((resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new RetouchError("cancelled", "Cancelled.")), { once: true });
          void hold.then(resolve);
        });
      }
      if (this.failDevelop) {
        const failure = this.failDevelop;
        this.failDevelop = null;
        throw failure;
      }
      const recipe = call.args.recipe!;
      const recipeKey = createHash("sha256").update(JSON.stringify(recipe)).digest("hex").slice(0, 16);
      const { cacheDir } = call.args;
      mkdirSync(cacheDir, { recursive: true });
      const developed = join(cacheDir, "developed.tif");
      const state = join(cacheDir, "developed.json");
      let reused = false;
      try {
        reused = existsSync(state) && (JSON.parse(readFileSync(state, "utf8")) as { recipeKey: string }).recipeKey === recipeKey;
      } catch {
        reused = false;
      }
      const tif = Buffer.concat([Buffer.from("tif:"), bytes]);
      writeFileSync(developed, tif);
      const rotated = recipe.v === 2 && recipe.geometry?.rotation === 1;
      const [width, height] = rotated ? [248, 188] : [188, 248];
      writeFileSync(state, JSON.stringify({ recipeKey, sha256, width, height, bytes: tif.length }));
      this.answered.push(recipe);
      const result: DevelopResult = {
        format: "raw", camera: CAMERA, profiles: PROFILES, width, height, bits: 16, profile: "ProPhoto RGB",
        sha256, size: bytes.length, recipe: this.answerRecipe ?? recipe, recipeKey, screen: join(cacheDir, "screen.jpg"), thumb: join(cacheDir, "thumb.jpg"),
        developed, developedBytes: tif.length, reused, ...this.report, ...(recipe.v === 1 ? { upgrade: this.upgrade } : {}),
      };
      return result as T;
    }
    const result: IngestResult = {
      format: "jpeg",
      width: 40,
      height: 30,
      bits: 8,
      profile: null,
      sha256,
      size: bytes.length,
      screen: join(call.args.cacheDir, "screen.jpg"),
      thumb: join(call.args.cacheDir, "thumb.jpg"),
    };
    return result as T;
  }
}

const CAMERA = { make: "Canon", model: "Canon EOS R6" };
const PROFILES = [{ id: "neutral", name: "Neutral" }];

/** Waits until every engine reply so far has settled and the importer has acted on it, chained develops included. */
async function settle(engine: StubEngine): Promise<void> {
  for (;;) {
    const count = engine.replies.length;
    await Promise.allSettled(engine.replies);
    await new Promise((resolve) => setImmediate(resolve));
    if (engine.replies.length === count) return;
  }
}

/** Waits until the condition holds, for 10 seconds at most: the files it waits for are real, and may take longer on a busy computer. */
async function until(condition: () => boolean): Promise<void> {
  for (const end = Date.now() + 10_000; !condition() && Date.now() < end;) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(condition(), "the condition never held");
}

type World = {
  dir: string; library: Library; engine: StubEngine; importer: Importer; changes: string[]; developedIds: string[]; logs: unknown[][];
  sessionId: string;
};

function setup(run: (t: World) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ur-importer-"));
    const library = new Library(join(dir, "sessions.sqlite"));
    try {
      const engine = new StubEngine();
      const changes: string[] = [];
      const developedIds: string[] = [];
      const logs: unknown[][] = [];
      const importer = new Importer({
        library, engine, cacheDir: join(dir, "cache"), onChange: (id) => changes.push(id), log: (...args) => logs.push(args),
        onDeveloped: (id) => developedIds.push(id),
      });
      mkdirSync(join(dir, "photos"));
      await run({ dir, library, engine, importer, changes, developedIds, logs, sessionId: library.addSession("Test", "folder").id });
    } finally {
      library.close();
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

const put = (dir: string, name: string, text = name) => {
  const path = join(dir, "photos", name);
  writeFileSync(path, text);
  return path;
};

test("classify by extension", () => {
  for (const name of ["a.jpg", "a.JPEG", "a.png", "a.WebP", "a.tif", "a.TIFF", "a.psd", "a.urxm", "a.URXM"]) assert.equal(classify(name), "photo", name);
  for (const name of ["a.cr2", "a.NEF", "a.dng", "a.arw"]) assert.equal(classify(name), "photo", name);
  assert.equal(classify("a.psb"), "psb");
  assert.equal(classify("C:\\x\\A.PSB"), "psb");
  for (const name of ["a.xmp", "a.txt", "noextension", "a.jpg.xmp"]) assert.equal(classify(name), "other", name);
});

test("register adds rows without reading and says which files were already there", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const a = put(dir, "a.jpg");
  const b = put(dir, "b.png");
  const first = importer.register(sessionId, [a, b]);
  assert.equal(first.fresh.length, 2);
  assert.deepEqual(first.already, []);
  assert.deepEqual(first.refused, []);
  assert.deepEqual(library.photos(sessionId).map((p) => p.status), ["reading", "reading"]);
  assert.equal(engine.calls.length, 0);
  const second = importer.register(sessionId, [a, put(dir, "c.CR3")]);
  assert.equal(second.fresh.length, 1);
  assert.deepEqual(second.already, ["a.jpg"]);
  assert.deepEqual(second.refused, []);
}));

test("readAll reads the given photos in order", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const { fresh } = importer.register(sessionId, [put(dir, "a.jpg"), put(dir, "b.png")]);
  await importer.readAll(fresh);
  assert.deepEqual(library.photos(sessionId).map((p) => p.status), ["ready", "ready"]);
  assert.deepEqual(engine.calls.map((c) => basename(c.args.path)), ["a.jpg", "b.png"]);
}));

test("listFolder lists the top level in natural order and refuses PSB", setup(async ({ dir }) => {
  put(dir, "IMG_10.jpg");
  put(dir, "IMG_2.jpg");
  put(dir, "img_1.PNG");
  put(dir, "IMG_3.CR2");
  put(dir, "big.psb");
  put(dir, "IMG_2.xmp");
  put(dir, ".hidden.jpg");
  put(dir, "notes.txt");
  mkdirSync(join(dir, "photos", "sub"));
  writeFileSync(join(dir, "photos", "sub", "inner.jpg"), "x");
  const { photos, refused } = await listFolder(join(dir, "photos"));
  assert.deepEqual(photos.map((p) => basename(p)), ["img_1.PNG", "IMG_2.jpg", "IMG_3.CR2", "IMG_10.jpg"]);
  assert.deepEqual(refused, [
    { name: "big.psb", message: "Large Document Format (PSB) files are not supported. Save as PSD or TIFF." },
  ]);
}));

test("listFolder works in a folder with another alphabet", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-importer-"));
  try {
    const folder = join(dir, "Zoë Зоя 写真");
    mkdirSync(folder);
    writeFileSync(join(folder, "фото 2.jpg"), "x");
    writeFileSync(join(folder, "фото 10.jpg"), "x");
    const { photos } = await listFolder(folder);
    assert.deepEqual(photos, [join(folder, "фото 2.jpg"), join(folder, "фото 10.jpg")]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("add creates reading rows first, then fills them from the engine", setup(async ({ dir, library, engine, importer, changes, sessionId }) => {
  const a = put(dir, "a.jpg", "aaaa");
  const b = put(dir, "b.jpg", "bbbbbb");
  let rowsDuringFirstCall: string[] = [];
  engine.onRequest = (call) => {
    if (engine.calls.length === 1) rowsDuringFirstCall = library.photos(sessionId).map((p) => `${p.name}:${p.status}`);
    assert.equal(call.cmd, "ingest");
    assert.equal(call.priority, "background");
  };
  const result = await importer.add(sessionId, [a, b]);
  assert.deepEqual(result, { added: 2, refused: [] });
  assert.deepEqual(rowsDuringFirstCall, ["a.jpg:reading", "b.jpg:reading"]);
  const photos = library.photos(sessionId);
  assert.deepEqual(photos.map((p) => p.status), ["ready", "ready"]);
  assert.equal(engine.calls[0]!.args.path, a);
  assert.equal(engine.calls[0]!.args.cacheDir, join(dir, "cache", photos[0]!.id));
  assert.equal(engine.calls[1]!.args.cacheDir, join(dir, "cache", photos[1]!.id));
  const first = photos[0]!;
  assert.equal(first.format, "jpeg");
  assert.equal(first.width, 40);
  assert.equal(first.size, 4);
  assert.equal(first.sha256, createHash("sha256").update("aaaa").digest("hex"));
  assert.equal(first.mtimeMs, Math.floor(statSync(a).mtimeMs));
  assert.equal(first.message, null);
  assert.ok(changes.includes(first.id));
  assert.equal((await importer.add(sessionId, [a])).added, 0);
  assert.equal(engine.calls.length, 2);
}));

test("an engine refusal marks the photo refused with its message", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const bad = put(dir, "cmyk.jpg");
  const good = put(dir, "good.jpg");
  engine.fail.set("cmyk.jpg", new RetouchError("refused", "CMYK files can’t be opened."));
  await importer.add(sessionId, [bad, good]);
  const [first, second] = library.photos(sessionId);
  assert.equal(first!.status, "refused");
  assert.equal(first!.message, "CMYK files can’t be opened.");
  assert.equal(second!.status, "ready");
}));

test("a stopped engine leaves the photo reading and add carries on", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const a = put(dir, "a.jpg");
  const b = put(dir, "b.jpg");
  engine.fail.set("a.jpg", new RetouchError("engine_stopped", "The image engine stopped. Try again."));
  const result = await importer.add(sessionId, [a, b]);
  assert.equal(result.added, 2);
  assert.deepEqual(library.photos(sessionId).map((p) => p.status), ["reading", "ready"]);
}));

test("a RAW file given by itself is added", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const raw = put(dir, "IMG_1.NEF");
  const other = put(dir, "x.xmp");
  const psb = put(dir, "x.psb");
  const result = await importer.add(sessionId, [raw, other, psb]);
  assert.deepEqual(result, {
    added: 1,
    refused: [
      { name: "x.xmp", message: "Ultimate Retoucher can’t open this kind of file." },
      { name: "x.psb", message: "Large Document Format (PSB) files are not supported. Save as PSD or TIFF." },
    ],
  });
  assert.equal(library.photos(sessionId).length, 1);
}));

test("a file that is gone when it is read becomes missing", setup(async ({ library, importer, sessionId, dir }) => {
  await importer.add(sessionId, [join(dir, "photos", "nothing.jpg")]);
  const photo = library.photos(sessionId)[0]!;
  assert.equal(photo.status, "missing");
  assert.equal(photo.message, MISSING);
}));

test("checkSession marks a moved original missing", setup(async ({ dir, library, importer, sessionId }) => {
  const a = put(dir, "a.jpg");
  await importer.add(sessionId, [a]);
  rmSync(a);
  await importer.checkSession(sessionId);
  const photo = library.photos(sessionId)[0]!;
  assert.equal(photo.status, "missing");
  assert.equal(photo.message, MISSING);
  assert.equal(photo.sha256 !== null, true);
}));

test("checkSession reads a changed file again and keeps its settings", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const a = put(dir, "a.jpg", "one");
  const b = put(dir, "b.jpg", "two");
  await importer.add(sessionId, [a, b]);
  const [photoA, photoB] = library.photos(sessionId);
  library.updatePhoto(photoA!.id, { settings: { exposure: 0.5 } });
  engine.calls = [];
  await importer.checkSession(sessionId);
  assert.equal(engine.calls.length, 0);
  writeFileSync(a, "one, but longer");
  utimesSync(a, new Date(), new Date(Date.now() + 5000));
  await importer.checkSession(sessionId);
  assert.deepEqual(engine.calls.map((c) => basename(c.args.path)), ["a.jpg"]);
  const after = library.photo(photoA!.id)!;
  assert.equal(after.sha256, createHash("sha256").update("one, but longer").digest("hex"));
  assert.equal(after.size, 15);
  assert.deepEqual(after.settings, { exposure: 0.5 });
  assert.equal(after.status, "ready");
  assert.equal(library.photo(photoB!.id)!.sha256, photoB!.sha256);
}));

test("checkSession reads a photo again that is still reading, and one that came back", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const a = put(dir, "a.jpg");
  const b = put(dir, "b.jpg");
  engine.fail.set("a.jpg", new RetouchError("cancelled", "Cancelled."));
  await importer.add(sessionId, [a, b]);
  engine.fail.clear();
  rmSync(b);
  await importer.checkSession(sessionId);
  assert.deepEqual(library.photos(sessionId).map((p) => p.status), ["ready", "missing"]);
  put(dir, "b.jpg");
  await importer.checkSession(sessionId);
  assert.deepEqual(library.photos(sessionId).map((p) => p.status), ["ready", "ready"]);
}));

test("relink accepts the same file without reading it again, and refuses a different one", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const a = put(dir, "a.jpg", "same bytes");
  await importer.add(sessionId, [a]);
  const photo = library.photos(sessionId)[0]!;
  rmSync(a);
  await importer.checkSession(sessionId);
  assert.equal(library.photo(photo.id)!.status, "missing");

  const other = put(dir, "other.jpg", "different bytes");
  await assert.rejects(importer.relink(photo.id, other), (e: unknown) => {
    assert.ok(e instanceof RetouchError);
    assert.equal(e.code, "not_same_photo");
    assert.equal(e.message, "That’s a different photo. Choose the same file.");
    return true;
  });
  assert.equal(library.photo(photo.id)!.path, a);
  assert.equal(library.photo(photo.id)!.status, "missing");

  mkdirSync(join(dir, "moved"));
  const moved = join(dir, "moved", "renamed.jpg");
  writeFileSync(moved, "same bytes");
  // The stub engine writes no pictures; with them in place the photo need not be read again.
  const cache = join(dir, "cache", photo.id);
  mkdirSync(cache, { recursive: true });
  for (const name of ["screen.jpg", "thumb.jpg"]) writeFileSync(join(cache, name), name);
  engine.calls = [];
  await importer.relink(photo.id, moved);
  assert.equal(engine.calls.length, 0);
  const after = library.photo(photo.id)!;
  assert.equal(after.path, moved);
  assert.equal(after.name, "renamed.jpg");
  assert.equal(after.status, "ready");
  assert.equal(after.message, null);
  assert.equal(after.size, 10);
  assert.equal(after.mtimeMs, Math.floor(statSync(moved).mtimeMs));
}));

test("relink of a photo that was never read reads the new file", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const a = put(dir, "a.jpg");
  engine.fail.set("a.jpg", new RetouchError("engine_stopped", "stopped"));
  await importer.add(sessionId, [a]);
  engine.fail.clear();
  const photo = library.photos(sessionId)[0]!;
  assert.equal(photo.sha256, null);
  const next = put(dir, "next.jpg", "new");
  await importer.relink(photo.id, next);
  const after = library.photo(photo.id)!;
  assert.equal(after.path, next);
  assert.equal(after.status, "ready");
  assert.equal(after.size, 3);
}));

test("Lightroom photos are left alone by checkSession", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const original = put(dir, "lr.jpg", "lightroom");
  await importer.add(sessionId, [original]);
  const photo = library.photos(sessionId)[0]!;
  const snapshot = put(dir, "snap.jpg", "snapshot");
  library.updatePhoto(photo.id, { snapshotPath: snapshot });
  rmSync(original);
  engine.calls = [];
  await importer.checkSession(sessionId);
  assert.equal(library.photo(photo.id)!.status, "ready");
  assert.equal(engine.calls.length, 0);
}));

test("ingestPhoto reads the snapshot when there is one and keeps settings", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const original = put(dir, "lr.jpg", "lightroom");
  await importer.add(sessionId, [original]);
  const photo = library.photos(sessionId)[0]!;
  const snapshot = put(dir, "snap.jpg", "snapshot");
  library.updatePhoto(photo.id, { snapshotPath: snapshot, settings: { warmth: 3 } });
  await importer.ingestPhoto(photo.id);
  assert.equal(engine.calls.at(-1)!.args.path, snapshot);
  // A photo from Lightroom is read at once: the customer is waiting for it in the window.
  assert.equal(engine.calls.at(-1)!.priority, "now");
  const after = library.photo(photo.id)!;
  assert.equal(after.size, 8);
  assert.deepEqual(after.settings, { warmth: 3 });
}));

const LOCKED = "This file can’t be read right now. Close it in other apps, then open the session again.";
const eacces = () => Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });

test("an unreadable file stays reading with a message and the batch goes on", setup(async ({ dir, library, engine, importer, logs, sessionId }) => {
  const a = put(dir, "a.jpg");
  const b = put(dir, "b.jpg");
  const c = put(dir, "c.jpg");
  const locked = eacces();
  engine.fail.set("b.jpg", locked);
  assert.deepEqual(await importer.add(sessionId, [a, b, c]), { added: 3, refused: [] });
  const photos = library.photos(sessionId);
  assert.deepEqual(photos.map((p) => p.status), ["ready", "reading", "ready"]);
  assert.equal(photos[1]!.message, LOCKED);
  assert.deepEqual(logs, [["A photo could not be read:", locked]]); // what went wrong is kept in the log
  engine.fail.clear();
  await importer.checkSession(sessionId);
  const after = library.photos(sessionId);
  assert.deepEqual(after.map((p) => p.status), ["ready", "ready", "ready"]);
  assert.equal(after[1]!.message, null);
}));

test("checkSession goes on past a photo that cannot be read", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const a = put(dir, "a.jpg", "one");
  const b = put(dir, "b.jpg", "two");
  await importer.add(sessionId, [a, b]);
  writeFileSync(a, "one changed");
  writeFileSync(b, "two changed");
  utimesSync(a, new Date(), new Date(Date.now() + 5000));
  utimesSync(b, new Date(), new Date(Date.now() + 5000));
  engine.fail.set("a.jpg", eacces());
  await importer.checkSession(sessionId);
  const [first, second] = library.photos(sessionId);
  assert.equal(first!.status, "reading");
  assert.equal(first!.message, LOCKED);
  assert.equal(second!.status, "ready");
  assert.equal(second!.size, 11);
}));

test("checkSession reads a Lightroom photo again that is still reading", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const original = put(dir, "lr.jpg", "lightroom");
  await importer.add(sessionId, [original]);
  const photo = library.photos(sessionId)[0]!;
  const snapshot = put(dir, "snap.jpg", "snapshot");
  library.updatePhoto(photo.id, { snapshotPath: snapshot, status: "reading" });
  engine.calls = [];
  await importer.checkSession(sessionId);
  assert.deepEqual(engine.calls.map((c) => c.args.path), [snapshot]);
  assert.equal(library.photo(photo.id)!.status, "ready");
}));

test("names equal under the collator are ordered by code units", setup(async ({ dir }) => {
  put(dir, "résumé.jpg");
  put(dir, "resume.jpg");
  const { photos } = await listFolder(join(dir, "photos"));
  assert.deepEqual(photos.map((p) => basename(p)), ["resume.jpg", "résumé.jpg"]);
}));

test("a Lightroom photo without a snapshot is never read", setup(async ({ dir, library, engine, importer }) => {
  const lr = library.addSession("Lightroom 17 Dec 2026", "lightroom");
  const path = put(dir, "lr.jpg", "lightroom");
  const photo = library.addPhoto(lr.id, path, "lr.jpg");
  await importer.ingestPhoto(photo.id);
  await importer.checkSession(lr.id);
  rmSync(path);
  await importer.checkSession(lr.id);
  assert.equal(engine.calls.length, 0);
  const after = library.photo(photo.id)!;
  assert.equal(after.status, "reading");
}));


const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const lit = (exposure: number): RawRecipe => ({ ...DEFAULT_RECIPE, light: { ...DEFAULT_RECIPE.light, exposure } });
const rawSettings = (photo: Parameters<typeof rawOf>[0]): RawSettings => {
  const raw = rawOf(photo);
  assert.ok(raw, "the photo has RAW settings");
  return raw;
};
const developCalls = (engine: StubEngine) => engine.calls.filter((c) => c.cmd === "develop");

/** A RAW photo that was read but not developed yet. */
async function readRaw(w: World, name = "IMG_1.CR3", text = name): Promise<string> {
  const { fresh } = w.importer.register(w.sessionId, [put(w.dir, name, text)]);
  assert.equal(await w.importer.ingestPhoto(fresh[0]!, { develop: false }), true);
  return fresh[0]!;
}

test("a RAW is inspected, not ingested, and its row holds the frame, 16 bits and the default recipe", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const raw = put(dir, "IMG_1.CR3", "raw bytes");
  const { fresh } = importer.register(sessionId, [raw]);
  await importer.readAll(fresh);
  assert.deepEqual(engine.calls.map((c) => [c.cmd, c.priority]), [["inspectRaw", "background"], ["develop", "background"]]);
  assert.equal(engine.calls[1]!.dropOnly, true);
  assert.equal(engine.calls[0]!.args.cacheDir, join(dir, "cache", fresh[0]!));
  const photo = library.photo(fresh[0]!)!;
  assert.equal(photo.format, "raw");
  assert.equal(photo.width, 188);
  assert.equal(photo.height, 248);
  assert.equal(photo.bits, 16);
  assert.equal(photo.profile, "ProPhoto RGB");
  assert.equal(photo.sha256, sha("raw bytes"));
  assert.equal(photo.status, "ready");
  const settings = rawSettings(photo);
  assert.equal(settings.state, "ready");
  assert.match(settings.recipeKey ?? "", RECIPE_KEY);
  assert.deepEqual(settings.recipe, DEFAULT_RECIPE);
  assert.deepEqual(settings.camera, CAMERA);
  assert.deepEqual(settings.profiles, PROFILES);
  assert.equal(settings.message, null);
}));

test("a provisional RAW is marked so until its development returns", setup(async ({ dir, library, engine, importer, sessionId }) => {
  for (const [name, between] of [["IMG_1.CR3", "provisional"], ["IMG_2_nopreview.CR3", "developing"]] as const) {
    const { fresh } = importer.register(sessionId, [put(dir, name)]);
    const release = engine.holdDevelops();
    const reading = importer.readAll(fresh);
    await until(() => developCalls(engine).some((c) => basename(c.args.path) === name));
    assert.equal(rawSettings(library.photo(fresh[0]!)!).state, between, name);
    release();
    await reading;
    assert.equal(rawSettings(library.photo(fresh[0]!)!).state, "ready", name);
  }
}));

test("develops come after every photo was read, in import order", setup(async ({ dir, engine, importer, sessionId }) => {
  const { fresh } = importer.register(sessionId, [put(dir, "A.CR3"), put(dir, "b.jpg"), put(dir, "B.NEF")]);
  await importer.readAll(fresh);
  assert.deepEqual(engine.calls.map((c) => `${c.cmd} ${basename(c.args.path)}`), [
    "inspectRaw A.CR3", "ingest b.jpg", "inspectRaw B.NEF", "develop A.CR3", "develop B.NEF",
  ]);
}));

test("a saved recipe is sent, not the default", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const { fresh } = importer.register(sessionId, [put(dir, "IMG_1.CR3")]);
  const recipe = lit(1);
  library.setRaw(fresh[0]!, { ...NOTHING_REPORTED, recipe, recipeKey: null, camera: { make: "", model: "" }, profiles: [], state: "developing", message: null });
  await importer.readAll(fresh);
  assert.deepEqual(developCalls(engine)[0]!.args.recipe, lit(1));
  assert.deepEqual(rawSettings(library.photo(fresh[0]!)!).recipe, recipe);
}));

test("the engine's RAW refusals make the photo refused with their message", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const a = put(dir, "a.CR3");
  const b = put(dir, "b.CR3");
  engine.fail.set("a.CR3", new RetouchError("raw_unsupported", "This camera isn’t supported yet."));
  engine.fail.set("b.CR3", new RetouchError("raw_corrupt", "This RAW file is damaged."));
  await importer.add(sessionId, [a, b]);
  const [first, second] = library.photos(sessionId);
  assert.equal(first!.status, "refused");
  assert.equal(first!.message, "This camera isn’t supported yet.");
  assert.equal(second!.status, "refused");
  assert.equal(second!.message, "This RAW file is damaged.");
  assert.equal(developCalls(engine).length, 0);
}));

test("a develop that fails keeps the recipe and the previous key", setup(async (w) => {
  const id = await readRaw(w);
  await w.importer.develop(id, "background");
  const key = rawSettings(w.library.photo(id)!).recipeKey;
  assert.match(key ?? "", RECIPE_KEY);
  w.engine.failDevelop = new RetouchError("failed", "boom");
  assert.equal(w.importer.setRecipe(id, lit(0.5)), true);
  await settle(w.engine);
  const after = rawSettings(w.library.photo(id)!);
  assert.equal(after.state, "failed");
  assert.equal(after.message, "boom");
  assert.deepEqual(after.recipe, lit(0.5));
  assert.equal(after.recipeKey, key);
  assert.equal(developCalls(w.engine).at(-1)!.priority, "now");
}));

test("setRecipe develops at once and a newer recipe drops a waiting develop", setup(async (w) => {
  const id = await readRaw(w);
  const a = lit(0.3);
  const b = lit(0.7);
  const release = w.engine.holdDevelops();
  w.changes.length = 0;
  assert.equal(w.importer.setRecipe(id, a), true);
  assert.equal(w.importer.setRecipe(id, b), true);
  const first = developCalls(w.engine)[0]!;
  assert.deepEqual(first.args.recipe, a);
  assert.equal(first.priority, "now");
  assert.equal(first.dropOnly, true);
  assert.equal(first.signal?.aborted, true);
  await until(() => developCalls(w.engine).length === 2);
  release();
  await settle(w.engine);
  assert.deepEqual(w.engine.answered, [b]);
  const after = rawSettings(w.library.photo(id)!);
  assert.equal(after.recipeKey, sha(JSON.stringify(b)).slice(0, 16));
  assert.deepEqual(after.recipe, b);
  assert.equal(after.state, "ready");
  assert.ok(w.changes.filter((c) => c === id).length >= 2);
  assert.equal(w.importer.setRecipe("no such photo", b), false);
  const { fresh } = w.importer.register(w.sessionId, [put(w.dir, "c.jpg")]);
  await w.importer.readAll(fresh);
  assert.equal(w.importer.setRecipe(fresh[0]!, b), false);
}));

test("a stale develop result is ignored", setup(async (w) => {
  const id = await readRaw(w);
  const a = lit(0.3);
  const b = lit(-0.4);
  const release = w.engine.holdDevelops();
  w.importer.setRecipe(id, a);
  await until(() => developCalls(w.engine).length === 1);
  const raw = rawSettings(w.library.photo(id)!);
  w.library.setRaw(id, { ...raw, recipe: b, state: "developing" });
  release();
  await settle(w.engine);
  assert.deepEqual(w.engine.answered, [a]);
  const after = rawSettings(w.library.photo(id)!);
  assert.equal(after.recipeKey, null);
  assert.equal(after.state, "developing");
  assert.deepEqual(after.recipe, b);
}));

test("a develop result for a file that was changed and read again meanwhile is ignored", setup(async (w) => {
  const id = await readRaw(w);
  const release = w.engine.holdDevelops();
  const developed = w.importer.develop(id, "background");
  await until(() => developCalls(w.engine).length === 1);
  const path = w.library.photo(id)!.path;
  writeFileSync(path, "second, longer");
  utimesSync(path, new Date(), new Date(Date.now() + 5000));
  await w.importer.ingestPhoto(id, { develop: false });
  release();
  await developed;
  assert.deepEqual(w.engine.answered, [DEFAULT_RECIPE]);
  assert.equal(w.library.photo(id)!.sha256, sha("second, longer"));
  const { recipe, recipeKey, wb } = rawSettings(w.library.photo(id)!);
  assert.deepEqual([recipe, recipeKey, wb], [DEFAULT_RECIPE, null, null]);
  assert.deepEqual(w.developedIds, []);
}));

test("ensureDeveloped develops again when the working copy is missing or stale", setup(async (w) => {
  const id = await readRaw(w);
  await w.importer.develop(id, "background");
  const folder = join(w.dir, "cache", id);
  const tif = join(folder, "developed.tif");
  const state = join(folder, "developed.json");
  const count = () => developCalls(w.engine).length;
  assert.equal(count(), 1);
  await w.importer.ensureDeveloped(id);
  assert.equal(count(), 1);

  rmSync(tif);
  await w.importer.ensureDeveloped(id);
  assert.equal(count(), 2);
  assert.equal(developCalls(w.engine).at(-1)!.priority, "now");
  assert.ok(existsSync(tif));
  await w.importer.ensureDeveloped(id);
  assert.equal(count(), 2);

  writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, "utf8")), recipeKey: "0123456789abcdef" }));
  await w.importer.ensureDeveloped(id);
  assert.equal(count(), 3);

  truncateSync(tif, statSync(tif).size - 1);
  await w.importer.ensureDeveloped(id);
  assert.equal(count(), 4);
  await w.importer.ensureDeveloped(id);
  assert.equal(count(), 4);
}));

test("ensureDeveloped trusts a record with the TIFF's modified time only when the time is the TIFF's", setup(async (w) => {
  const id = await readRaw(w);
  await w.importer.develop(id, "background");
  const folder = join(w.dir, "cache", id);
  const [tif, state] = [join(folder, "developed.tif"), join(folder, "developed.json")];
  const count = () => developCalls(w.engine).length;
  const record = (mtime: unknown) => writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, "utf8")), mtime }));
  const time = () => statSync(tif, { bigint: true }).mtimeNs;

  record(time().toString()); // as the engine writes it: nanoseconds, as text
  await w.importer.ensureDeveloped(id);
  assert.equal(count(), 1);

  const old = statSync(tif);
  writeFileSync(tif, readFileSync(tif).reverse()); // another picture of the same length
  utimesSync(tif, old.atime, new Date(old.mtimeMs + 5000));
  assert.equal(statSync(tif).size, old.size);
  await w.importer.ensureDeveloped(id);
  assert.equal(count(), 2);

  record(Number(time())); // no text: it can't be exact
  await w.importer.ensureDeveloped(id);
  assert.equal(count(), 3);
  await w.importer.ensureDeveloped(id); // the stub's record has no time, as every record of an older build
  assert.equal(count(), 3);
}));

test("onDeveloped is called after each successful develop", setup(async ({ dir, engine, importer, developedIds, sessionId }) => {
  const { fresh } = importer.register(sessionId, [put(dir, "A.CR3"), put(dir, "b.jpg"), put(dir, "B.NEF")]);
  await importer.readAll(fresh);
  assert.deepEqual(developedIds, [fresh[0], fresh[2]]);
  engine.failDevelop = new RetouchError("failed", "boom");
  importer.setRecipe(fresh[0]!, lit(0.1));
  await settle(engine);
  assert.deepEqual(developedIds, [fresh[0], fresh[2]]);
  importer.setRecipe(fresh[2]!, lit(0.2));
  await settle(engine);
  assert.deepEqual(developedIds, [fresh[0], fresh[2], fresh[2]]);
}));

test("checkSession re-inspects and re-develops a changed RAW file", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const path = put(dir, "IMG_1.CR3", "first");
  const { fresh } = importer.register(sessionId, [path]);
  await importer.readAll(fresh);
  const recipe = lit(-1);
  importer.setRecipe(fresh[0]!, recipe);
  await settle(engine);
  engine.calls = [];
  await importer.checkSession(sessionId);
  assert.equal(engine.calls.length, 0);
  writeFileSync(path, "second, longer");
  utimesSync(path, new Date(), new Date(Date.now() + 5000));
  await importer.checkSession(sessionId);
  assert.deepEqual(engine.calls.map((c) => c.cmd), ["inspectRaw", "develop"]);
  assert.deepEqual(engine.calls[1]!.args.recipe, recipe);
  const after = library.photo(fresh[0]!)!;
  assert.equal(after.sha256, sha("second, longer"));
  const raw = rawSettings(after);
  assert.deepEqual(raw.recipe, recipe);
  assert.equal(raw.state, "ready");
}));

test("a recipe set during a re-inspection is kept", setup(async ({ dir, library, engine, importer, sessionId }) => {
  const path = put(dir, "IMG_1.CR3", "first");
  const { fresh } = importer.register(sessionId, [path]);
  await importer.readAll(fresh);
  const b = lit(0.8);
  writeFileSync(path, "second, longer");
  utimesSync(path, new Date(), new Date(Date.now() + 5000));
  let set = false;
  engine.onRequest = (call) => {
    // While the engine reads the changed file, the customer moves a slider.
    if (call.cmd !== "inspectRaw" || set) return;
    set = true;
    assert.equal(importer.setRecipe(fresh[0]!, b), true);
  };
  await importer.checkSession(sessionId);
  await settle(engine);
  assert.ok(set);
  const raw = rawSettings(library.photo(fresh[0]!)!);
  assert.deepEqual(raw.recipe, b);
  assert.equal(raw.state, "ready");
  assert.equal(raw.recipeKey, sha(JSON.stringify(b)).slice(0, 16));
  assert.deepEqual(developCalls(engine).at(-1)!.args.recipe, b);
}));

/** A new importer on the same library and cache, as after the app was quit and opened again. */
const relaunched = (w: World) => new Importer({ library: w.library, engine: w.engine, cacheDir: join(w.dir, "cache"), onChange: () => {}, log: () => {} });

test("checkSession develops the RAW photos the last run left provisional or developing", setup(async (w) => {
  const a = await readRaw(w, "A.CR3");
  const b = await readRaw(w, "B.CR3");
  assert.equal(rawSettings(w.library.photo(a)!).state, "provisional");
  w.library.setRaw(b, { ...rawSettings(w.library.photo(b)!), state: "developing" });
  const importer = relaunched(w);
  const release = w.engine.holdDevelops();
  await importer.checkSession(w.sessionId);
  await importer.checkSession(w.sessionId);
  await until(() => developCalls(w.engine).length >= 1);
  release();
  await until(() => [a, b].every((id) => rawSettings(w.library.photo(id)!).state === "ready"));
  await settle(w.engine);
  assert.deepEqual(developCalls(w.engine).map((c) => `${basename(c.args.path)} ${c.priority}`), ["A.CR3 background", "B.CR3 background"]);
  await importer.checkSession(w.sessionId);
  await settle(w.engine);
  assert.equal(developCalls(w.engine).length, 2);
}));

test("ensureDeveloped develops at once a RAW photo the last run left developing", setup(async (w) => {
  const id = await readRaw(w);
  w.library.setRaw(id, { ...rawSettings(w.library.photo(id)!), state: "developing" });
  await relaunched(w).ensureDeveloped(id);
  assert.deepEqual(developCalls(w.engine).map((c) => c.priority), ["now"]);
  assert.equal(rawSettings(w.library.photo(id)!).state, "ready");
}));

test("opening a photo that waits for its development moves it to the front", setup(async (w) => {
  const { fresh } = w.importer.register(w.sessionId, ["A.CR3", "B.CR3", "C.CR3"].map((name) => put(w.dir, name)));
  const [, , c] = fresh;
  const release = w.engine.holdDevelops();
  const reading = w.importer.readAll(fresh);
  await until(() => developCalls(w.engine).length === 1);
  const opened = w.importer.ensureDeveloped(c!);
  void w.importer.ensureDeveloped(c!);
  assert.deepEqual(developCalls(w.engine).map((call) => `${basename(call.args.path)} ${call.priority}`), ["A.CR3 background", "C.CR3 now"]);
  release();
  await opened;
  assert.equal(rawSettings(w.library.photo(c!)!).state, "ready");
  await reading;
  await settle(w.engine);
  assert.deepEqual(developCalls(w.engine).map((call) => `${basename(call.args.path)} ${call.priority}`), [
    "A.CR3 background", "C.CR3 now", "B.CR3 background",
  ]);
  assert.ok(fresh.every((id) => rawSettings(w.library.photo(id)!).state === "ready"));
}));

test("ensureDeveloped marks a photo whose working copy is gone developing before it returns", setup(async (w) => {
  const id = await readRaw(w);
  await w.importer.develop(id, "background");
  rmSync(join(w.dir, "cache", id, "developed.tif"));
  const developed = w.importer.ensureDeveloped(id);
  // The tools are opened right after this call: they must see the photo waiting, not a ready one with no copy.
  assert.equal(rawSettings(w.library.photo(id)!).state, "developing");
  await developed;
  assert.equal(rawSettings(w.library.photo(id)!).state, "ready");
}));

// ---------------------------------------------------------------- .urxm

const URXM_KEY = Buffer.alloc(32, 7); // A test key, never the real one.
const NO_KEY = "This version of Ultimate Retoucher cannot write or open .urxm files.";
const DAMAGED = "This .urxm file is damaged or was changed, so it cannot be opened.";
const CACHE_FULL = "The disk that holds Ultimate Retoucher’s cache is full, so this file can’t be opened until some space is free.";

/** Answers every ingest as the engine does for a 16-bit TIFF of 60 x 50, and writes its two pictures; `lie` changes the answer. */
class TiffEngine implements EngineLike {
  calls: Call[] = [];
  lie: Partial<IngestResult> = {};

  async request<T>(cmd: string, args: object, options?: RequestOptions): Promise<T> {
    const call: Call = { cmd, args: args as Call["args"], priority: options?.priority };
    this.calls.push(call);
    const bytes = readFileSync(call.args.path);
    for (const name of ["screen.jpg", "thumb.jpg"]) writeFileSync(join(call.args.cacheDir, name), name);
    return {
      format: "tiff", width: 60, height: 50, bits: 16, profile: "Adobe RGB (1998)", sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length, screen: join(call.args.cacheDir, "screen.jpg"), thumb: join(call.args.cacheDir, "thumb.jpg"), ...this.lie,
    } as T;
  }
}

type UrxmWorld = World & { tiffs: TiffEngine; path: string; plain: Buffer };

/** A world with a TiffEngine, an importer with `key`, and photos/one.urxm made from `plain`. */
const urxmSetup = (run: (w: UrxmWorld) => Promise<void>, key: Buffer | null = URXM_KEY) => setup(async (w) => {
  const tiffs = new TiffEngine();
  const importer = new Importer({
    library: w.library, engine: tiffs, cacheDir: join(w.dir, "cache"), onChange: (id) => w.changes.push(id),
    log: (...args) => w.logs.push(args), urxmKey: () => key,
  });
  const plain = Buffer.concat([Buffer.from("II*\0"), randomBytes(65_536)]);
  const tiff = join(w.dir, "plain.tif");
  writeFileSync(tiff, plain);
  const path = join(w.dir, "photos", "one.urxm");
  await encryptFile(tiff, path, {
    key: URXM_KEY,
    header: { profile: "adobe-rgb", width: 60, height: 50, bits: 16, sha256: createHash("sha256").update(plain).digest("hex"), app: "9.9.9-test" },
  });
  await run({ ...w, importer, tiffs, path, plain });
});

test("a .urxm photo is read through its decrypted TIFF and keeps its own identity", urxmSetup(async (w) => {
  await w.importer.add(w.sessionId, [w.path]);
  const [photo] = w.library.photos(w.sessionId);
  const opened = join(w.dir, "cache", photo!.id, "opened.tif");
  assert.deepEqual(w.tiffs.calls, [{ cmd: "ingest", args: { path: opened, cacheDir: join(w.dir, "cache", photo!.id) }, priority: "background" }]);
  assert.deepEqual(readFileSync(opened), w.plain);
  assert.deepEqual([photo!.status, photo!.message, photo!.format, photo!.path], ["ready", null, "urxm", w.path]);
  assert.deepEqual([photo!.width, photo!.height, photo!.bits, photo!.profile], [60, 50, 16, "Adobe RGB (1998)"]);
  assert.equal(photo!.sha256, await sha256Of(w.path));
  assert.equal(photo!.size, statSync(w.path).size);

  await w.importer.checkSession(w.sessionId); // Nothing changed: it is not read again.
  assert.equal(w.tiffs.calls.length, 1);
}));

/** Damages one byte of the .urxm, as a later change on disk. */
function damage(path: string): void {
  const bytes = readFileSync(path);
  bytes[bytes.length - 100]! ^= 1;
  writeFileSync(path, bytes);
  utimesSync(path, new Date(), new Date(Date.now() + 5000));
}

test("a .urxm photo changed on disk is refused when it is damaged, and its old TIFF and pictures are deleted", urxmSetup(async (w) => {
  await w.importer.add(w.sessionId, [w.path]);
  const cache = join(w.dir, "cache", w.library.photos(w.sessionId)[0]!.id);
  assert.deepEqual(readdirSync(cache).sort(), ["opened.json", "opened.tif", "screen.jpg", "thumb.jpg"]);
  damage(w.path);
  await w.importer.checkSession(w.sessionId);
  const [photo] = w.library.photos(w.sessionId);
  assert.deepEqual([photo!.status, photo!.message], ["refused", DAMAGED]);
  assert.deepEqual(readdirSync(join(w.dir, "cache", photo!.id)), []);
  assert.equal(w.tiffs.calls.length, 1);
}));

test("a refused .urxm pointed at a good copy of the same file is read again, and has its pictures", urxmSetup(async (w) => {
  await w.importer.add(w.sessionId, [w.path]);
  const { id } = w.library.photos(w.sessionId)[0]!;
  const cache = join(w.dir, "cache", id);
  const copy = join(w.dir, "good copy.urxm");
  writeFileSync(copy, readFileSync(w.path));
  damage(w.path);
  await w.importer.checkSession(w.sessionId);
  assert.equal(w.library.photo(id)!.status, "refused");
  assert.deepEqual(readdirSync(cache), []);

  await w.importer.relink(id, copy);

  const photo = w.library.photo(id)!;
  assert.deepEqual([photo.status, photo.message, photo.path, photo.name], ["ready", null, copy, "good copy.urxm"]);
  assert.equal(w.tiffs.calls.length, 2);
  assert.deepEqual(readdirSync(cache).sort(), ["opened.json", "opened.tif", "screen.jpg", "thumb.jpg"]);
}));

test("a .urxm that has its pictures is not read again when it is pointed at a copy of the same file", urxmSetup(async (w) => {
  await w.importer.add(w.sessionId, [w.path]);
  const { id } = w.library.photos(w.sessionId)[0]!;
  const copy = join(w.dir, "good copy.urxm");
  writeFileSync(copy, readFileSync(w.path));
  rmSync(w.path);
  await w.importer.checkSession(w.sessionId);
  assert.equal(w.library.photo(id)!.status, "missing");

  await w.importer.relink(id, copy);

  const photo = w.library.photo(id)!;
  assert.deepEqual([photo.status, photo.message, photo.path], ["ready", null, copy]);
  assert.equal(w.tiffs.calls.length, 1);
}));

test("a changed .urxm read by a build without a key loses the TIFF and pictures of the earlier read", urxmSetup(async (w) => {
  await w.importer.add(w.sessionId, [w.path]);
  damage(w.path);
  const importer = new Importer({ library: w.library, engine: w.tiffs, cacheDir: join(w.dir, "cache"), onChange: () => {}, urxmKey: () => null });
  await importer.checkSession(w.sessionId);
  const [photo] = w.library.photos(w.sessionId);
  assert.deepEqual([photo!.status, photo!.message], ["refused", NO_KEY]);
  assert.deepEqual(readdirSync(join(w.dir, "cache", photo!.id)), []);
}));

test("a refused .urxm whose old TIFF cannot be deleted is left reading, and tried again by the next check", urxmSetup(async (w) => {
  await w.importer.add(w.sessionId, [w.path]);
  const cache = join(w.dir, "cache", w.library.photos(w.sessionId)[0]!.id);
  damage(w.path);
  // Without a key the photo is refused before its old TIFF is touched, so the refusal itself has to delete it.
  const importer = new Importer({ library: w.library, engine: w.tiffs, cacheDir: join(w.dir, "cache"), onChange: () => {}, log: () => {}, urxmKey: () => null });
  rmSync(join(cache, "opened.tif"));
  mkdirSync(join(cache, "opened.tif")); // A folder of that name: rm refuses it.
  await importer.checkSession(w.sessionId);
  assert.equal(w.library.photos(w.sessionId)[0]!.status, "reading");
  assert.deepEqual(readdirSync(cache), ["opened.tif"]);

  rmSync(join(cache, "opened.tif"), { recursive: true });
  writeFileSync(join(cache, "opened.tif"), "plaintext");
  await importer.checkSession(w.sessionId);
  const [photo] = w.library.photos(w.sessionId);
  assert.deepEqual([photo!.status, photo!.message], ["refused", NO_KEY]);
  assert.deepEqual(readdirSync(cache), []);
}));

test("a .urxm that finds the cache disk full is refused with its own words, and read again by a later check", urxmSetup(async (w) => {
  const open = fs.open;
  // The decrypted part is the only file made with "wx" before the record.
  const spy = mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    if (args[1] === "wx") throw Object.assign(new Error("full"), { code: "ENOSPC" });
    return open(...args);
  });
  syncBuiltinESMExports();
  try {
    await w.importer.add(w.sessionId, [w.path]);
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
  const state = () => w.library.photos(w.sessionId).map((photo) => [photo.status, photo.message]);
  assert.deepEqual(state(), [["refused", CACHE_FULL]]);
  assert.equal(w.tiffs.calls.length, 0);
  assert.deepEqual(readdirSync(join(w.dir, "cache", w.library.photos(w.sessionId)[0]!.id)), []);
  await w.importer.checkSession(w.sessionId);
  assert.deepEqual(state(), [["ready", null]]);
}));

test("a tampered .urxm is refused and leaves no TIFF", urxmSetup(async (w) => {
  const bytes = readFileSync(w.path);
  bytes[bytes.length - 100]! ^= 1;
  writeFileSync(w.path, bytes);
  await w.importer.add(w.sessionId, [w.path]);
  const [photo] = w.library.photos(w.sessionId);
  assert.deepEqual([photo!.status, photo!.message, photo!.size], ["refused", DAMAGED, bytes.length]);
  assert.deepEqual(readdirSync(join(w.dir, "cache", photo!.id)), []);
  assert.equal(w.tiffs.calls.length, 0);
}));

test("a build without a key refuses a .urxm and never asks the engine", urxmSetup(async (w) => {
  await w.importer.add(w.sessionId, [w.path]);
  const [photo] = w.library.photos(w.sessionId);
  assert.deepEqual([photo!.status, photo!.message], ["refused", NO_KEY]);
  assert.equal(w.tiffs.calls.length, 0);
}, null));

for (const lie of [{ width: 61 }, { height: 51 }, { bits: 8 }] satisfies Partial<IngestResult>[]) {
  test(`a .urxm whose TIFF does not match its header is refused: ${Object.keys(lie)[0]}`, urxmSetup(async (w) => {
    w.tiffs.lie = lie;
    await w.importer.add(w.sessionId, [w.path]);
    const [photo] = w.library.photos(w.sessionId);
    assert.deepEqual([photo!.status, photo!.message], ["refused", DAMAGED]);
    assert.deepEqual(readdirSync(join(w.dir, "cache", photo!.id)), []);
  }));
}

test("a .urxm whose TIFF the engine refuses leaves no TIFF by the time it is refused", urxmSetup(async (w) => {
  const left: string[][] = [];
  const engine: EngineLike = { request: () => Promise.reject(new RetouchError("refused", "Not a picture.")) };
  const importer: Importer = new Importer({
    library: w.library, engine, cacheDir: join(w.dir, "cache"), urxmKey: () => URXM_KEY,
    onChange: (id) => { if (w.library.photo(id)!.status === "refused") left.push(readdirSync(join(w.dir, "cache", id))); },
  });
  await importer.add(w.sessionId, [w.path]);
  const [photo] = w.library.photos(w.sessionId);
  assert.deepEqual([photo!.status, photo!.message], ["refused", "Not a picture."]);
  assert.deepEqual(left, [[]]);
}));

test("a .urxm refused for want of a key is read again by a session check once there is a key, and not before", urxmSetup(async (w) => {
  let key: Buffer | null = null;
  const importer = new Importer({ library: w.library, engine: w.tiffs, cacheDir: join(w.dir, "cache"), onChange: (id) => w.changes.push(id), urxmKey: () => key });
  await importer.add(w.sessionId, [w.path]);
  const status = () => w.library.photos(w.sessionId).map((photo) => [photo.status, photo.message]);
  assert.deepEqual(status(), [["refused", NO_KEY]]);
  const before = w.changes.length;
  await importer.checkSession(w.sessionId);
  assert.deepEqual(status(), [["refused", NO_KEY]]);
  assert.equal(w.changes.length, before);
  key = URXM_KEY;
  await importer.checkSession(w.sessionId);
  assert.deepEqual(status(), [["ready", null]]);
  assert.equal(w.tiffs.calls.length, 1);
}));

test("a .urxm refused for another reason is not read again by a session check", urxmSetup(async (w) => {
  w.tiffs.lie = { width: 61 };
  await w.importer.add(w.sessionId, [w.path]);
  await w.importer.checkSession(w.sessionId);
  assert.equal(w.tiffs.calls.length, 1);
}));

// ---------------------------------------------------------------- recipe version 2 and what a develop reports

const OLD: RawRecipe = { v: 1, profile: "neutral", wb: { mode: "asShot", warmth: 20, tint: 0 }, exposure: 0.3 };
const AS_SHOT = { temp: 5122, tint: -3 };
const USED = { temp: 5648, tint: 2, source: "camera" as const };
const rawNow = (w: World, id: string): RawSettings => rawSettings(w.library.photo(id)!);
const count = (w: World) => developCalls(w.engine).length;

/** A read RAW photo that was developed with this recipe. */
async function developed(w: World, recipe: RawRecipe = DEFAULT_RECIPE): Promise<string> {
  const id = await readRaw(w);
  w.library.setRaw(id, { ...rawNow(w, id), recipe });
  await w.importer.develop(id, "background");
  assert.equal(rawNow(w, id).state, "ready");
  return id;
}

test("a fresh RAW handoff waits for development and freezes the selected revision", setup(async (w) => {
  const id = await developed(w);
  const workspace = () => rawWorkspaceOf(w.library.photo(id)!);
  assert.deepEqual(workspace(), { editing: true, applied: null });
  const release = w.engine.holdDevelops();
  const recipe = lit(1);
  w.importer.setRecipe(id, recipe);
  const waiting = w.importer.finishRawWorkspace(id, false);
  assert.deepEqual(workspace(), { editing: true, applied: null });
  release();
  await waiting;
  assert.deepEqual(workspace(), { editing: false, applied: { recipe, recipeKey: rawNow(w, id).recipeKey } });
  const applied = workspace()!.applied;
  w.importer.beginRawWorkspace(id);
  w.importer.setRecipe(id, lit(2));
  await settle(w.engine);
  assert.deepEqual(appliedRawForExport(w.library.photo(id)!, rawNow(w, id)), applied);
  await w.importer.finishRawWorkspace(id, true);
  assert.deepEqual(rawNow(w, id).recipe, recipe);
  assert.equal(workspace()!.editing, false);
}));

test("a RAW from an earlier app resumes Retoucher and keeps its recipe when starting a draft", setup(async (w) => {
  const id = await developed(w, OLD);
  const row = w.library.photo(id)!;
  const { rawWorkspace: _workspace, ...settings } = row.settings;
  w.library.updatePhoto(id, { settings });
  assert.equal(rawWorkspaceOf(w.library.photo(id)!), undefined);
  w.importer.beginRawWorkspace(id);
  assert.deepEqual(rawWorkspaceOf(w.library.photo(id)!)?.applied?.recipe, OLD);
  assert.equal(rawWorkspaceOf(w.library.photo(id)!)?.editing, true);
}));

test("a new import starts with the version 2 default; a stored version 1 recipe is sent, answered and kept as it is", setup(async (w) => {
  const { fresh } = w.importer.register(w.sessionId, [put(w.dir, "new.CR3"), put(w.dir, "old.CR3")]);
  w.library.setRaw(fresh[1]!, { ...NOTHING_REPORTED, recipe: OLD, recipeKey: null, camera: { make: "", model: "" }, profiles: [], state: "developing", message: null });
  await w.importer.readAll(fresh);
  assert.deepEqual(developCalls(w.engine).map((call) => call.args.recipe), [DEFAULT_RECIPE, OLD]);
  assert.deepEqual(rawNow(w, fresh[0]!).recipe, DEFAULT_RECIPE);
  assert.deepEqual([rawNow(w, fresh[1]!).recipe, rawNow(w, fresh[1]!).v1], [OLD, null]);
}));

test("a develop stores what the engine reported, the matching exposure for a version 1 recipe only", setup(async (w) => {
  const id = await developed(w);
  const { wb, asShot, upgradeExposure, profileFallback } = rawNow(w, id);
  assert.deepEqual([wb, asShot, upgradeExposure, profileFallback], [USED, AS_SHOT, null, false]);
  w.library.setRaw(id, { ...rawNow(w, id), recipe: OLD });
  await w.importer.develop(id, "background");
  assert.equal(rawNow(w, id).upgradeExposure, 1.6);
}));

test("reported numbers that are missing or out of range are not stored, and the photo is ready all the same", setup(async (w) => {
  w.engine.report = { ...w.engine.report, wb: { temp: 1500, tint: 0, source: "generic" }, asShot: undefined as never };
  w.engine.upgrade = { exposure: 9 };
  const id = await developed(w, OLD);
  const { wb, asShot, upgradeExposure } = rawNow(w, id);
  assert.deepEqual([wb, asShot, upgradeExposure], [null, null, null]);
}));

test("setRecipe drops the reported white balance when the white balance changes, and keeps it for Light and the profile (Review Focus 3)", setup(async (w) => {
  const id = await developed(w);
  const release = w.engine.holdDevelops();
  w.importer.setRecipe(id, lit(1));
  assert.deepEqual(rawNow(w, id).wb, USED);
  w.importer.setRecipe(id, { ...DEFAULT_RECIPE, profile: "soft" });
  assert.deepEqual(rawNow(w, id).wb, USED);
  w.importer.setRecipe(id, { ...DEFAULT_RECIPE, wb: { mode: "auto" } });
  assert.deepEqual([rawNow(w, id).wb, rawNow(w, id).asShot], [null, AS_SHOT]); // the camera's own never changes with the recipe
  release();
  await settle(w.engine);
  assert.deepEqual(rawNow(w, id).wb, USED);
  const again = w.engine.holdDevelops();
  for (const temp of [3000, 3001]) {
    w.importer.setRecipe(id, { ...DEFAULT_RECIPE, wb: { mode: "custom", temp, tint: 0 } });
    assert.equal(rawNow(w, id).wb, null);
  }
  again();
  await settle(w.engine);
}));

test("the first version 2 recipe keeps the version 1 one beside it, and later changes leave that alone", setup(async (w) => {
  const id = await developed(w, OLD);
  w.importer.setRecipe(id, lit(1));
  assert.deepEqual([rawNow(w, id).v1, rawNow(w, id).upgradeExposure], [OLD, null]);
  await settle(w.engine);
  w.importer.setRecipe(id, DEFAULT_RECIPE);
  await settle(w.engine);
  assert.deepEqual([rawNow(w, id).recipe, rawNow(w, id).v1], [DEFAULT_RECIPE, OLD]);
}));

test("Try again: the stored version 1 recipe is developed again unchanged, and its numbers stay", setup(async (w) => {
  const id = await developed(w, OLD);
  w.engine.failDevelop = new RetouchError("failed", "boom");
  assert.equal(w.importer.setRecipe(id, OLD), true);
  await settle(w.engine);
  assert.equal(rawNow(w, id).state, "failed");
  assert.equal(w.importer.setRecipe(id, OLD), true);
  const { recipe, upgradeExposure, wb, v1 } = rawNow(w, id);
  assert.deepEqual([recipe, upgradeExposure, wb, v1], [OLD, 1.6, USED, null]);
  await settle(w.engine);
  assert.deepEqual([rawNow(w, id).state, developCalls(w.engine).at(-1)!.args.recipe], ["ready", OLD]);
}));

test("a profile the camera does not have: the answer says so, the asked profile stays, another profile clears it", setup(async (w) => {
  const id = await readRaw(w);
  w.engine.report = { ...w.engine.report, profileFallback: true };
  w.importer.setRecipe(id, { ...DEFAULT_RECIPE, profile: "studio-x" });
  await settle(w.engine);
  assert.deepEqual([rawNow(w, id).profileFallback, rawNow(w, id).recipe.profile], [true, "studio-x"]);
  const release = w.engine.holdDevelops();
  w.importer.setRecipe(id, { ...lit(1), profile: "studio-x" });
  assert.equal(rawNow(w, id).profileFallback, true);
  w.importer.setRecipe(id, DEFAULT_RECIPE);
  assert.equal(rawNow(w, id).profileFallback, false);
  release();
  await settle(w.engine);
}));

test("a develop that answers with another recipe fails, is logged, and stores nothing of it", setup(async (w) => {
  const id = await developed(w, OLD);
  const { recipeKey } = rawNow(w, id);
  for (const recipe of [lit(0.3), { v: 3 }]) {
    w.logs.length = 0;
    w.engine.answerRecipe = recipe as RawRecipe;
    await w.importer.develop(id, "background");
    const raw = rawNow(w, id);
    assert.deepEqual([raw.state, raw.message, raw.recipe, raw.recipeKey], ["failed", "Something went wrong. Please try again.", OLD, recipeKey]);
    assert.equal(w.logs.length, 1);
  }
}));

test("a changed file that is read again clears the reported numbers and keeps the recipes", setup(async (w) => {
  const id = await developed(w, OLD);
  w.importer.setRecipe(id, lit(1));
  await settle(w.engine);
  const path = w.library.photo(id)!.path;
  writeFileSync(path, "second, longer");
  utimesSync(path, new Date(), new Date(Date.now() + 5000));
  await w.importer.ingestPhoto(id, { develop: false });
  const { recipe, v1, wb, asShot, upgradeExposure, profileFallback } = rawNow(w, id);
  assert.deepEqual([recipe, v1, wb, asShot, upgradeExposure, profileFallback], [lit(1), OLD, null, null, null, false]);
}));

test("a recipe this version can't read is left alone until Reset all: not developed, not written, not even when the file changed", setup(async (w) => {
  const id = await developed(w);
  const stored = { ...rawNow(w, id), recipe: { v: 3, look: "x" }, future: 1 };
  w.library.updatePhoto(id, { settings: { raw: stored } });
  const before = count(w);
  const path = w.library.photo(id)!.path;
  await w.importer.develop(id, "now");
  await w.importer.ensureDeveloped(id);
  await w.importer.checkSession(w.sessionId);
  writeFileSync(path, "second, longer");
  utimesSync(path, new Date(), new Date(Date.now() + 5000));
  await w.importer.checkSession(w.sessionId);
  await settle(w.engine);
  assert.equal(w.library.photo(id)!.sha256, sha("second, longer")); // the photo itself was read
  assert.equal(w.importer.setRecipe(id, lit(1)), false);
  assert.equal(count(w), before);
  assert.deepEqual(w.library.photo(id)!.settings.raw, stored);
  assert.equal(w.importer.setRecipe(id, DEFAULT_RECIPE), true);
  await settle(w.engine);
  assert.deepEqual([rawNow(w, id).newer, rawNow(w, id).recipe, rawNow(w, id).state], [false, DEFAULT_RECIPE, "ready"]);
}));

/** The photo as app 0.8.0 stored it: developed, its working copy fresh, none of the numbers protocol 9 reports. */
async function fromOldApp(w: World): Promise<string> {
  const id = await developed(w, OLD);
  const { recipe, recipeKey, camera, profiles, state, message } = rawNow(w, id);
  w.library.setRaw(id, { recipe, recipeKey, camera, profiles, state, message } as RawSettings);
  w.changes.length = 0;
  w.developedIds.length = 0;
  return id;
}

test("a photo of app 0.8.0 with a fresh working copy: the engine is asked once, quietly, for its numbers (Review Focus 4)", setup(async (w) => {
  const id = await fromOldApp(w);
  const { recipeKey } = rawNow(w, id);
  const screen = screenOf(w.library.photo(id)!);
  const release = w.engine.holdDevelops();
  w.importer.showing(id);
  await w.importer.ensureDeveloped(id);
  await w.importer.ensureDeveloped(id);
  await until(() => count(w) === 2);
  const { args, priority } = developCalls(w.engine).at(-1)!;
  assert.deepEqual([args.recipe, args.keep, priority], [OLD, true, "now"]);
  assert.deepEqual([rawNow(w, id).state, w.changes], ["ready", []]); // no "Developing…", and no new state while it is asked
  release();
  await settle(w.engine);
  const { recipe, recipeKey: key, state, wb, asShot, upgradeExposure } = rawNow(w, id);
  assert.deepEqual([recipe, key, state, wb, asShot, upgradeExposure], [OLD, recipeKey, "ready", USED, AS_SHOT, 1.6]);
  assert.equal(screenOf(w.library.photo(id)!), screen); // so main does not start the tools again
  assert.deepEqual([w.changes, w.developedIds], [[id], []]);
  await w.importer.ensureDeveloped(id);
  await settle(w.engine);
  assert.equal(count(w), 2);
}));

test("when the quiet question fails the photo stays ready, and the next opening asks again", setup(async (w) => {
  const id = await fromOldApp(w);
  w.engine.failDevelop = new RetouchError("engine_stopped", "The image engine stopped. Try again.");
  await w.importer.ensureDeveloped(id);
  await settle(w.engine);
  assert.deepEqual([rawNow(w, id).state, rawNow(w, id).message, rawNow(w, id).wb, w.logs.length], ["ready", null, null, 1]);
  await w.importer.ensureDeveloped(id);
  await settle(w.engine);
  assert.deepEqual(rawNow(w, id).wb, USED);
}));

test("a recipe set while the quiet question is on its way wins", setup(async (w) => {
  const id = await fromOldApp(w);
  const release = w.engine.holdDevelops();
  await w.importer.ensureDeveloped(id);
  await until(() => count(w) === 2);
  w.importer.setRecipe(id, DEFAULT_RECIPE);
  release();
  await settle(w.engine);
  assert.deepEqual([rawNow(w, id).recipe, rawNow(w, id).upgradeExposure, rawNow(w, id).v1], [DEFAULT_RECIPE, null, OLD]);
}));

test("when the engine answers the quiet question with a new key, it is stored like any develop", setup(async (w) => {
  const id = await fromOldApp(w);
  const { recipeKey } = rawNow(w, id);
  w.library.setRaw(id, { ...rawNow(w, id), recipeKey: "0123456789abcdef" });
  const state = join(w.dir, "cache", id, "developed.json");
  writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, "utf8")), recipeKey: "0123456789abcdef" }));
  await w.importer.ensureDeveloped(id);
  await settle(w.engine);
  assert.deepEqual([rawNow(w, id).recipeKey, rawNow(w, id).wb, w.developedIds], [recipeKey, USED, [id]]);
}));

test("only the open photo's own develops at once are kept in the engine's memory", setup(async (w) => {
  const id = await developed(w);
  const other = await readRaw(w, "IMG_2.CR3");
  const keeps = () => developCalls(w.engine).map((call) => call.args.keep);
  await w.importer.develop(other, "now");
  w.importer.showing(id);
  await w.importer.develop(id, "background");
  await w.importer.develop(other, "now"); // as a Lightroom photo that arrives while another photo is open
  assert.deepEqual(keeps(), [undefined, undefined, undefined, undefined]);
  w.importer.setRecipe(id, lit(1));
  await settle(w.engine);
  assert.equal(keeps().at(-1), true);
}));

test("leaving the open RAW photo tells the engine to forget it, once; a failure is only logged", setup(async (w) => {
  const id = await developed(w);
  const other = await readRaw(w, "IMG_2.CR3");
  const { fresh } = w.importer.register(w.sessionId, [put(w.dir, "c.jpg")]);
  await w.importer.readAll(fresh);
  const forgets = () => w.engine.calls.filter((call) => call.cmd === "forgetRaw");
  w.importer.showing(null);
  w.importer.showing(fresh[0]!);
  w.importer.showing(id);
  w.importer.showing(id);
  assert.equal(forgets().length, 0);
  for (const [next, times] of [[other, 1], [fresh[0]!, 2], [null, 2], [id, 2], [null, 3]] as const) {
    w.importer.showing(next);
    assert.equal(forgets().length, times, String(next));
  }
  assert.deepEqual([forgets()[0]!.args, forgets()[0]!.priority], [{}, "now"]);
  w.logs.length = 0;
  w.engine.failForget = new Error("boom");
  w.importer.showing(id);
  w.importer.showing(null);
  await settle(w.engine);
  assert.equal(w.logs.length, 1);
}));

test("a RAW photo opened while it is still being read counts as the open one once it is read", setup(async (w) => {
  const { fresh } = w.importer.register(w.sessionId, [put(w.dir, "IMG_1.CR3"), put(w.dir, "IMG_2.CR3")]);
  const id = fresh[0]!;
  const forgets = () => w.engine.calls.filter((call) => call.cmd === "forgetRaw").length;
  w.importer.showing(fresh[1]!);
  w.importer.showing(id); // the photo left was not read yet: nothing of it is in memory
  assert.equal(forgets(), 0);
  await w.importer.readAll(fresh);
  w.importer.setRecipe(id, lit(1));
  await settle(w.engine);
  assert.deepEqual([developCalls(w.engine).at(-1)!.args.keep, forgets()], [true, 0]);
  w.importer.showing(null);
  w.importer.showing(null);
  assert.equal(forgets(), 1);
}));

test("an open RAW photo whose session was removed is forgotten when it is left", setup(async (w) => {
  w.importer.showing(await developed(w));
  w.library.removeSession(w.sessionId);
  w.importer.showing(null);
  assert.equal(w.engine.calls.filter((call) => call.cmd === "forgetRaw").length, 1);
}));

test("main says which photo is open before it asks for its develop, which is then kept in the engine's memory", () => {
  const source = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
  const from = source.indexOf('handle("openTools"');
  const handler = source.slice(from, source.indexOf("\n  });", from));
  const showing = handler.indexOf("importer.showing(id);");
  assert.ok(from > 0 && showing > 0, "openTools must call importer.showing");
  assert.ok(handler.indexOf("importer.ensureDeveloped(id)") > showing, "importer.showing must come before ensureDeveloped");
});

test("RAW rotation stores new dimensions and locks framing after a painted mask", setup(async (w) => {
  const id = await developed(w);
  const rotated = { ...DEFAULT_RECIPE, geometry: { rotation: 1 } };
  assert.equal(w.importer.setRecipe(id, rotated), true);
  await settle(w.engine);
  const photo = w.library.photo(id)!;
  assert.deepEqual([photo.width, photo.height, rawOf(photo)?.recipe], [248, 188, rotated]);
  await assert.rejects(w.importer.neutralPoint(id, 0.5, 0.5), { code: "invalid" });
  w.library.setRetouch(id, { ...DEFAULT_RETOUCH, volume: { ...DEFAULT_RETOUCH.volume, mask: "0123456789abcdef" } });
  assert.throws(() => w.importer.setRecipe(id, DEFAULT_RECIPE), { code: "invalid" });
  assert.equal(w.importer.setRecipe(id, { ...rotated, effects: { grain: 50 } }), true);
  await settle(w.engine);
  assert.equal(readRetouch(w.library.photo(id)!.settings.retouch).settings.volume.mask, "0123456789abcdef");
}));

test("neutralPoint asks at once for the photo's file, gives back Kelvin and tint only, and stores nothing", setup(async (w) => {
  const id = await developed(w);
  const before = rawNow(w, id);
  assert.deepEqual(await w.importer.neutralPoint(id, 0.25, 0.75), { temp: 4800, tint: 6 });
  const call = w.engine.calls.at(-1)!;
  assert.deepEqual([call.cmd, call.args, call.priority], ["neutralPoint", { path: w.library.photo(id)!.path, x: 0.25, y: 0.75 }, "now"]);
  assert.deepEqual(rawNow(w, id), before);
}));

test("neutralPoint reads the snapshot that was developed, when the photo has one", setup(async (w) => {
  const id = await developed(w);
  const snapshotPath = put(w.dir, "snapshot.CR3");
  w.library.updatePhoto(id, { snapshotPath });
  await w.importer.neutralPoint(id, 0.5, 0.5);
  assert.equal(w.engine.calls.at(-1)!.args.path, snapshotPath);
}));

test("the window's rawNeutral goes through the preload and main's handler, and gets the answer and refusals back", setup(async (w) => {
  const id = await developed(w);
  // Both sides as written: main's handler is cut out of main.ts, the preload is bundled and given a stand-in for electron.
  const channels = new Map<string, (...args: unknown[]) => unknown>();
  const handle = (name: string, run: (...args: unknown[]) => unknown) => channels.set(`retouch:${name}`, (...args) => toResult(() => run(...args)));
  const main = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
  const from = main.indexOf('handle("rawNeutral"');
  assert.ok(from > 0, "main.ts must handle rawNeutral");
  new Function("handle", "rawNeutralArgs", "importer", main.slice(from, main.indexOf("\n  });", from) + 6))(handle, rawNeutralArgs, w.importer);
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/preload/preload.ts", import.meta.url))],
    bundle: true, write: false, format: "cjs", platform: "node", external: ["electron"],
  });
  let bridge: RetouchBridge | undefined;
  const electron = {
    contextBridge: { exposeInMainWorld: (_name: string, api: RetouchBridge) => { bridge = api; } },
    ipcRenderer: { invoke: (channel: string, ...args: unknown[]) => channels.get(channel)!(...args) },
  };
  new Function("require", outputFiles[0]!.text)(() => electron);

  assert.deepEqual(await bridge!.rawNeutral(id, 0.25, 0.75), { ok: true, value: { temp: 4800, tint: 6 } });
  const asked = w.engine.calls.length;
  assert.deepEqual(await bridge!.rawNeutral(id, 1.5, 0.5), { ok: false, code: "invalid", message: "That request isn’t valid." });
  assert.equal(w.engine.calls.length, asked);
  const words = "That point is too bright to read. Pick a grey or white area that is not blown out.";
  w.engine.fail.set("IMG_1.CR3", new RetouchError("refused", words));
  assert.deepEqual(await bridge!.rawNeutral(id, 0.5, 0.5), { ok: false, code: "refused", message: words });
}));

test("neutralPoint passes the engine's refusal on, and refuses a photo that is no RAW or can't be read", setup(async (w) => {
  const id = await developed(w);
  const words = "That point is too colourful to be neutral. Pick a grey or white area.";
  w.engine.fail.set("IMG_1.CR3", new RetouchError("refused", words));
  await assert.rejects(w.importer.neutralPoint(id, 0.5, 0.5), { code: "refused", message: words });
  w.engine.fail.clear();
  const { fresh } = w.importer.register(w.sessionId, [put(w.dir, "c.jpg")]);
  await w.importer.readAll(fresh);
  w.library.updatePhoto(id, { settings: { raw: { ...rawNow(w, id), recipe: { v: 3 } } } });
  for (const bad of [fresh[0]!, "no such photo", id]) await assert.rejects(w.importer.neutralPoint(bad, 0.5, 0.5), { code: "invalid" });
}));

test("neutralPoint refuses a photo whose file is gone in the exporter's words, and does not ask the engine", setup(async (w) => {
  const id = await developed(w);
  const asked = w.engine.calls.length;
  rmSync(w.library.photo(id)!.path);
  await assert.rejects(w.importer.neutralPoint(id, 0.5, 0.5), { code: "missing", message: MISSING });
  assert.equal(w.engine.calls.length, asked);
}));

test("neutralPoint fails on an answer that is no white balance", setup(async (w) => {
  const id = await developed(w);
  w.engine.neutral = { temp: 1, tint: 0 };
  await assert.rejects(w.importer.neutralPoint(id, 0.5, 0.5), { message: "The engine answered a neutral point with no white balance." });
}));
