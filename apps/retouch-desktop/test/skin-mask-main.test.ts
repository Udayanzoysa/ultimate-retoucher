import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import type { EngineCmd, EngineLike, RequestOptions } from "../src/main/engine.ts";
import { RetouchError } from "../src/main/errors.ts";
import { Library } from "../src/main/library.ts";
import { maskTarget, skinMapArg, skinMaskFileName, SkinMaskPrep, type SkinMaskPrepOptions } from "../src/main/skin-mask.ts";
import { encryptFile } from "../src/main/urxm.ts";
import { DEFAULT_RECIPE, NOTHING_REPORTED, type RawState } from "../src/shared/raw.ts";
import { DEFAULT_SKIN_MASK, type SkinMaskSettings } from "../src/shared/skin-mask.ts";

const NO_FACE = "No face found in this photo.";
const FAILED = "Couldn’t prepare this tool.";
const OWN_PHOTO = "That file is the photo itself. Choose another name.";
const BAD_NAME = "That name can’t be used. Choose a shorter one.";
const PART = /^\..+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.part$/;
const W = 40;
const H = 30;

type Call = {
  cmd: EngineCmd; args: Record<string, unknown>; options?: RequestOptions;
  /** The engine has begun on it: as in `Engine`, an abort of a `dropOnly` request is then ignored. */
  running: boolean;
  resolve: (v: unknown) => void; reject: (e: Error) => void;
};

/** An engine whose replies the test gives by hand. */
class Manual implements EngineLike {
  calls: Call[] = [];
  request<T>(cmd: EngineCmd, args: object, options?: RequestOptions): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const call: Call = { cmd, args: args as Call["args"], options, running: false, resolve: resolve as Call["resolve"], reject };
      options?.signal?.addEventListener("abort", () => {
        if (options.dropOnly && !call.running) reject(new RetouchError("cancelled", "Cancelled."));
      }, { once: true });
      this.calls.push(call);
    });
  }
}

/** A minimal JPEG: SOI, the frame header, EOI. */
function jpeg(width: number, height: number): Buffer {
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.from([0xff, 0xd9])]);
}

type World = {
  dir: string; cacheDir: string; library: Library; sessionId: string; engine: Manual; prep: SkinMaskPrep; logs: unknown[][];
  photo(name: string): string;
};

function setup(run: (w: World) => Promise<void>, more: Partial<SkinMaskPrepOptions> = {}) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ur-skin-mask-"));
    const library = new Library(join(dir, "sessions.sqlite"));
    try {
      const cacheDir = join(dir, "cache");
      const engine = new Manual();
      const logs: unknown[][] = [];
      const prep = new SkinMaskPrep({ library, engine, cacheDir, log: (...a) => logs.push(a), ...more });
      const sessionId = library.addSession("S", "folder").id;
      const photo: World["photo"] = (name) => {
        const path = join(dir, name);
        writeFileSync(path, `photo ${name}`);
        const row = library.addPhoto(sessionId, path, name);
        library.updatePhoto(row.id, { status: "ready", format: "jpeg", width: 400, height: 300, bits: 8, sha256: "a".repeat(64) });
        mkdirSync(join(cacheDir, row.id, "retouch"), { recursive: true });
        writeFileSync(join(cacheDir, row.id, "screen.jpg"), jpeg(W, H));
        return row.id;
      };
      await run({ dir, cacheDir, library, sessionId, engine, prep, logs, photo });
    } finally {
      library.close();
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 15));
/** Waits for the engine's `n`th call (files are read before it), for at most about three seconds. */
const called = async (w: World, n: number): Promise<Call> => {
  for (let i = 0; i < 200 && w.engine.calls.length < n; i++) await flush();
  assert.equal(w.engine.calls.length, n);
  return w.engine.calls[n - 1]!;
};
const maps = (width = W, height = H) => [
  { name: "skinScore", file: "skin-skinScore.f16", width, height, channels: 4 },
  { name: "skinCut", file: "skin-skinCut.f16", width, height, channels: 1 },
];
const ready = (width = W, height = H) => ({ state: "ready", changes: maps(width, height), facts: { faces: 1 } });
const none = { state: "none", code: "no_face", message: NO_FACE };
/** The files of a folder that are not the photos, the cache or the library. */
const partsIn = (folder: string) => readdirSync(folder).filter((name) => name.endsWith(".part"));

// ---------------------------------------------------------------- open

test("test_open_ready: asks for the maps at the screen copy's size, and is ready with that size", setup(async (w) => {
  const id = w.photo("a.jpg");
  const opened = w.prep.open(id);
  const call = await called(w, 1);
  assert.equal(call.cmd, "skinMask");
  assert.deepEqual(call.args, { source: join(w.dir, "a.jpg"), cacheDir: join(w.cacheDir, id), size: [W, H] });
  assert.equal(call.options?.priority, "now");
  assert.equal(call.options?.dropOnly, true);
  assert.ok(call.options?.signal);
  call.resolve(ready());
  assert.deepEqual(await opened, { photoId: id, state: "ready", width: W, height: H });
  assert.deepEqual(w.logs, []);
}));

test("a photo from Lightroom is read from its snapshot", setup(async (w) => {
  const id = w.photo("a.tif");
  const snapshotPath = join(w.dir, "snapshot.tif");
  w.library.updatePhoto(id, { snapshotPath });
  const opened = w.prep.open(id);
  const call = await called(w, 1);
  assert.equal(call.args.source, snapshotPath);
  call.resolve(ready());
  assert.equal((await opened).state, "ready");
}));

test("test_open_none: no face gives none with the engine's message", setup(async (w) => {
  const id = w.photo("a.jpg");
  const opened = w.prep.open(id);
  (await called(w, 1)).resolve(none);
  assert.deepEqual(await opened, { photoId: id, state: "none", message: NO_FACE });
  assert.deepEqual(w.logs, []);
}));

test("test_open_drops_stale: a newer photo drops the older request, which resolves stale", setup(async (w) => {
  const [a, b] = [w.photo("a.jpg"), w.photo("b.jpg")];
  const first = w.prep.open(a);
  const callA = await called(w, 1);
  const second = w.prep.open(b);
  assert.equal(callA.options!.signal!.aborted, true);
  assert.deepEqual(await first, { photoId: a, state: "stale" });
  const callB = await called(w, 2);
  assert.equal(callB.options!.signal!.aborted, false);
  callB.resolve(ready());
  assert.deepEqual(await second, { photoId: b, state: "ready", width: W, height: H });
  assert.deepEqual(w.logs, []);
}));

test("the older photo is stale at once even when the engine has begun on it; its late answer is not heard", setup(async (w) => {
  const [a, b] = [w.photo("a.jpg"), w.photo("b.jpg")];
  for (const late of [(call: Call) => call.resolve(ready()), (call: Call) => call.reject(new RetouchError("failed", "boom"))]) {
    const at = w.engine.calls.length;
    const first = w.prep.open(a);
    const callA = await called(w, at + 1);
    callA.running = true;
    const second = w.prep.open(b);
    assert.deepEqual(await first, { photoId: a, state: "stale" }); // the engine has not answered yet
    const callB = await called(w, at + 2);
    late(callA);
    callB.resolve(none);
    assert.deepEqual(await second, { photoId: b, state: "none", message: NO_FACE });
  }
  assert.deepEqual(w.logs, []);
}));

test("a photo replaced before its screen copy is read asks the engine nothing", setup(async (w) => {
  const [a, b] = [w.photo("a.jpg"), w.photo("b.jpg")];
  const first = w.prep.open(a);
  const second = w.prep.open(b);
  assert.deepEqual(await first, { photoId: a, state: "stale" });
  const call = await called(w, 1);
  assert.equal(call.args.cacheDir, join(w.cacheDir, b));
  call.resolve(ready());
  assert.equal((await second).state, "ready");
}));

test("showing another photo, or none, drops the request; showing the same one keeps it", setup(async (w) => {
  const id = w.photo("a.jpg");
  for (const other of [w.photo("b.jpg"), null]) {
    const opened = w.prep.open(id);
    const call = await called(w, w.engine.calls.length + 1);
    w.prep.showing(id);
    assert.equal(call.options!.signal!.aborted, false);
    w.prep.showing(other);
    assert.equal(call.options!.signal!.aborted, true);
    assert.deepEqual(await opened, { photoId: id, state: "stale" });
  }
  w.prep.showing(null); // nothing is open: nothing to drop
}));

test("a photo removed, or read again with other content, while its skin is found is stale", setup(async (w) => {
  const changed = w.photo("a.jpg");
  let opened = w.prep.open(changed);
  let call = await called(w, 1);
  w.library.updatePhoto(changed, { sha256: "b".repeat(64) });
  call.resolve(ready());
  assert.deepEqual(await opened, { photoId: changed, state: "stale" });
  const removed = w.photo("b.jpg");
  opened = w.prep.open(removed);
  call = await called(w, 2);
  w.library.removeSession(w.sessionId);
  call.reject(new RetouchError("failed", "The photo's folder is gone."));
  assert.deepEqual(await opened, { photoId: removed, state: "stale" });
  assert.deepEqual(w.logs, []);
}));

test("a failed request, a wrong reply and an unreadable screen copy fail with one message, and the reason is logged", setup(async (w) => {
  const id = w.photo("a.jpg");
  const failed = { photoId: id, state: "failed", message: FAILED };
  const boom = new RetouchError("engine_stopped", "The image engine stopped. Try again.");
  let opened = w.prep.open(id);
  (await called(w, 1)).reject(boom);
  assert.deepEqual(await opened, failed);
  assert.equal(w.logs.length, 1);
  assert.equal(w.logs[0]!.at(-1), boom);
  const wrong = [
    null, {}, { state: "ready" }, ready(W + 1, H), ready(W, H - 1), { state: "ready", changes: maps().reverse() },
    { state: "ready", changes: maps().slice(0, 1) }, { state: "ready", changes: maps().map((map) => ({ ...map, channels: 3 })) },
  ];
  for (const reply of wrong) {
    opened = w.prep.open(id);
    (await called(w, w.engine.calls.length + 1)).resolve(reply);
    assert.deepEqual(await opened, failed);
  }
  assert.equal(w.logs.length, 1 + wrong.length);
  const calls = w.engine.calls.length;
  rmSync(join(w.cacheDir, id, "screen.jpg"));
  assert.deepEqual(await w.prep.open(id), failed);
  assert.equal(w.engine.calls.length, calls);
}));

test("a photo still being read is working, a missing one fails, and neither asks the engine; an unknown one is refused", setup(async (w) => {
  const id = w.photo("a.jpg");
  w.library.updatePhoto(id, { status: "reading" });
  assert.deepEqual(await w.prep.open(id), { photoId: id, state: "working" });
  w.library.updatePhoto(id, { status: "missing", message: "The original isn’t where it was." });
  assert.deepEqual(await w.prep.open(id), { photoId: id, state: "failed", message: FAILED });
  await assert.rejects(w.prep.open("00000000-0000-4000-8000-000000000000"), { code: "invalid" });
  assert.equal(w.engine.calls.length, 0);
}));

test("a RAW photo being developed answers working", setup(async (w) => {
  const id = w.photo("IMG_1.CR3");
  w.library.updatePhoto(id, { format: "raw", bits: 16 });
  const raw = (state: RawState, recipeKey: string | null) => w.library.setRaw(id, {
    ...NOTHING_REPORTED, recipe: structuredClone(DEFAULT_RECIPE), recipeKey, camera: { make: "Canon", model: "Canon EOS R6" }, profiles: [], state, message: null,
  });
  raw("provisional", null);
  assert.deepEqual(await w.prep.open(id), { photoId: id, state: "working" });
  raw("developing", "0123456789abcdef");
  assert.deepEqual(await w.prep.open(id), { photoId: id, state: "working" });
  assert.equal(w.engine.calls.length, 0);
  raw("ready", "fedcba9876543210");
  const opened = w.prep.open(id);
  const call = await called(w, 1);
  assert.equal(call.args.source, join(w.cacheDir, id, "developed.tif"));
  call.resolve(ready());
  assert.equal((await opened).state, "ready");
}));

// ---------------------------------------------------------------- data

test("test_data_reads_skin_files: each map comes from its own skin- files, as the engine wrote it", setup(async (w) => {
  const id = w.photo("a.jpg");
  const folder = join(w.cacheDir, id, "retouch");
  const write = (name: string, channels: number, bytes: Buffer, meta: object = {}) => {
    writeFileSync(join(folder, `skin-${name}.json`), JSON.stringify({ key: "k", width: 3, height: 2, channels, ...meta }));
    writeFileSync(join(folder, `skin-${name}.f16`), bytes);
  };
  assert.equal(await w.prep.data(id, "skinScore"), null); // nothing found yet
  assert.deepEqual(w.logs, []);
  const score = Buffer.from(Array.from({ length: 3 * 2 * 4 * 2 }, (_, i) => i));
  const cut = Buffer.from(Array.from({ length: 3 * 2 * 1 * 2 }, (_, i) => 200 + i));
  write("skinScore", 4, score);
  write("skinCut", 1, cut);
  const gotScore = await w.prep.data(id, "skinScore");
  assert.deepEqual({ ...gotScore, data: null }, { width: 3, height: 2, channels: 4, data: null });
  assert.ok(gotScore!.data instanceof ArrayBuffer);
  assert.deepEqual(Buffer.from(gotScore!.data), score);
  const gotCut = await w.prep.data(id, "skinCut");
  assert.deepEqual({ ...gotCut, data: null }, { width: 3, height: 2, channels: 1, data: null });
  assert.deepEqual(Buffer.from(gotCut!.data), cut);
  // Files that are not whole, or not this map's, give nothing, and say so in the log.
  write("skinCut", 1, cut.subarray(1));
  assert.equal(await w.prep.data(id, "skinCut"), null);
  write("skinCut", 4, cut);
  assert.equal(await w.prep.data(id, "skinCut"), null);
  write("skinCut", 1, Buffer.alloc(0), { width: 0 });
  assert.equal(await w.prep.data(id, "skinCut"), null);
  writeFileSync(join(folder, "skin-skinCut.json"), "{");
  assert.equal(await w.prep.data(id, "skinCut"), null);
  writeFileSync(join(folder, "skin-skinCut.json"), "null");
  assert.equal(await w.prep.data(id, "skinCut"), null);
  assert.equal(w.logs.length, 5);
}));

test("only the two map names of a photo in the library are read", setup(async (w) => {
  const id = w.photo("a.jpg");
  for (const name of ["skinScore", "skinCut"]) assert.equal(skinMapArg(name), name);
  for (const name of ["heal", "toString", "../x", "", 1, null, undefined, ["skinCut"]]) {
    assert.throws(() => skinMapArg(name), { code: "invalid" });
    await assert.rejects(w.prep.data(id, name as "skinCut"), { code: "invalid" });
  }
  for (const wrong of ["../a", "00000000-0000-4000-8000-000000000000"]) {
    await assert.rejects(w.prep.data(wrong, "skinCut"), { code: "invalid" });
  }
}));

// ---------------------------------------------------------------- save

const SETTINGS: SkinMaskSettings = { coverage: "face", sensitivity: 60, edgeRefine: false };

test("test_save_success: the engine writes a part file beside the target, which then gets its name", setup(async (w) => {
  const id = w.photo("a.jpg");
  const folder = join(w.dir, "masks");
  mkdirSync(folder);
  const target = join(folder, "a_SkinMask.png");
  for (const bytes of ["mask one", "mask two"]) { // the second save replaces the first, as the save dialog asked
    const saved = w.prep.save(id, SETTINGS, target);
    const call = await called(w, w.engine.calls.length + 1);
    assert.equal(call.cmd, "skinMaskSave");
    const part = call.args.part as string;
    assert.deepEqual(call.args, { source: join(w.dir, "a.jpg"), cacheDir: join(w.cacheDir, id), settings: SETTINGS, part });
    assert.equal(call.options?.priority, "now");
    assert.equal(call.options?.signal, undefined); // a save is never dropped
    assert.equal(dirname(part), folder);
    assert.match(basename(part), PART);
    assert.ok(basename(part).startsWith(".a_SkinMask.png."));
    writeFileSync(part, bytes);
    call.resolve({ width: 400, height: 300 });
    assert.deepEqual(await saved, { saved: target });
    assert.equal(readFileSync(target, "utf8"), bytes);
    assert.deepEqual(readdirSync(folder), ["a_SkinMask.png"]);
  }
  assert.equal(readFileSync(join(w.dir, "a.jpg"), "utf8"), "photo a.jpg");
  assert.deepEqual(w.logs, []);
}));

test("save failure leaves nothing: no part file, no target, and the engine's reason", setup(async (w) => {
  const id = w.photo("a.jpg");
  const folder = join(w.dir, "masks");
  mkdirSync(folder);
  const target = join(folder, "a_SkinMask.png");
  const reasons = [
    new RetouchError("failed", "There isn’t enough free space in “masks”."),
    new RetouchError("no_face", NO_FACE),
    new RetouchError("engine_stopped", "The image engine stopped. Try again."), // a crash half way
  ];
  for (const reason of reasons) {
    const saved = w.prep.save(id, SETTINGS, target);
    const call = await called(w, w.engine.calls.length + 1);
    writeFileSync(call.args.part as string, "hal");
    call.reject(reason);
    assert.deepEqual(await saved, { error: reason.message });
    assert.deepEqual(readdirSync(folder), []);
  }
  // A mask that is already there stays as it was.
  writeFileSync(target, "older mask");
  const saved = w.prep.save(id, SETTINGS, target);
  const call = await called(w, w.engine.calls.length + 1);
  writeFileSync(call.args.part as string, "hal");
  call.reject(reasons[0]!);
  await saved;
  assert.deepEqual(readdirSync(folder), ["a_SkinMask.png"]);
  assert.equal(readFileSync(target, "utf8"), "older mask");
}));

test("a folder that is gone, or a target that can't be written, gives a plain reason and leaves no part file", setup(async (w) => {
  const id = w.photo("a.jpg");
  assert.deepEqual(await w.prep.save(id, SETTINGS, join(w.dir, "gone", "m.png")), { error: "The folder “gone” isn’t there anymore." });
  assert.equal(w.engine.calls.length, 0); // found out before the engine works on it
  const folder = join(w.dir, "masks");
  mkdirSync(join(folder, "m.png"), { recursive: true }); // a folder has the target's name
  const saved = w.prep.save(id, SETTINGS, join(folder, "m.png"));
  const call = await called(w, 1);
  writeFileSync(call.args.part as string, "mask");
  call.resolve({ width: 400, height: 300 });
  assert.deepEqual(await saved, { error: "Ultimate Retoucher can’t write “m.png” in the folder “masks”. Choose another name or folder." });
  assert.deepEqual(readdirSync(folder), ["m.png"]);
}));

test("a name too long for a file gives a sentence about the name; a folder that is gone still gives the folder's", setup(async (w) => {
  const id = w.photo("a.jpg");
  const folder = join(w.dir, "masks");
  mkdirSync(folder);
  const long = `${"m".repeat(240)}.png`; // a name the system takes, but its part file's is longer
  assert.deepEqual(await w.prep.save(id, SETTINGS, join(folder, long)), { error: BAD_NAME });
  assert.deepEqual(await w.prep.save(id, SETTINGS, join(w.dir, "gone", long)), { error: "The folder “gone” isn’t there anymore." });
  assert.equal(w.engine.calls.length, 0);
  assert.deepEqual(readdirSync(folder), []);
}));

test("a save onto the photo's own path is refused, however the path is written", setup(async (w) => {
  const id = w.photo("Portrait.png");
  const path = join(w.dir, "Portrait.png");
  const link = join(w.dir, "cache", "link"); // another way into the same folder
  symlinkSync(w.dir, link, "junction");
  const spellings = [path, `${w.dir}/cache/../Portrait.png`, join(link, "Portrait.png")];
  if (process.platform === "win32") spellings.push(path.toUpperCase(), path.replaceAll("\\", "/"));
  for (const target of spellings) {
    assert.deepEqual(await w.prep.save(id, SETTINGS, target), { error: OWN_PHOTO }, target);
  }
  // Lightroom's copy and the snapshot the engine reads are both the photo.
  const snapshotPath = join(w.dir, "snapshot.png");
  writeFileSync(snapshotPath, "snapshot");
  w.library.updatePhoto(id, { snapshotPath });
  assert.deepEqual(await w.prep.save(id, SETTINGS, snapshotPath), { error: OWN_PHOTO });
  assert.deepEqual(await w.prep.save(id, SETTINGS, path), { error: OWN_PHOTO });
  assert.equal(w.engine.calls.length, 0);
  assert.equal(readFileSync(path, "utf8"), "photo Portrait.png");
  assert.equal(readFileSync(snapshotPath, "utf8"), "snapshot");
  assert.deepEqual(partsIn(w.dir), []);
}));

test("a save goes on while another photo is opened", setup(async (w) => {
  const [a, b] = [w.photo("a.jpg"), w.photo("b.jpg")];
  const target = join(w.dir, "a_SkinMask.png");
  const saved = w.prep.save(a, SETTINGS, target);
  const call = await called(w, 1);
  const opened = w.prep.open(b);
  (await called(w, 2)).resolve(ready());
  assert.equal((await opened).state, "ready");
  w.prep.showing(null);
  writeFileSync(call.args.part as string, "mask");
  call.resolve({ width: 400, height: 300 });
  assert.deepEqual(await saved, { saved: target });
}));

test("part files of saves the app quits on are removed", setup(async (w) => {
  const id = w.photo("a.jpg");
  await w.prep.discardParts(); // nothing to remove
  void w.prep.save(id, SETTINGS, join(w.dir, "m.png")); // quitting: its answer never comes
  const part = (await called(w, 1)).args.part as string;
  writeFileSync(part, "hal");
  await w.prep.discardParts();
  assert.equal(existsSync(part), false);
  assert.deepEqual(partsIn(w.dir), []);
  assert.deepEqual(w.logs, []);
}));

test("a second save to a file that is being written is refused; the first is not harmed, and the file is free again after", setup(async (w) => {
  const [a, b] = [w.photo("a.jpg"), w.photo("b.jpg")];
  const folder = join(w.dir, "masks");
  mkdirSync(folder);
  const target = join(folder, "m_SkinMask.png");
  const first = w.prep.save(a, SETTINGS, target);
  const call = await called(w, 1);
  const refused = { error: "A mask is already being saved to that file. Choose another name." };
  assert.deepEqual(await w.prep.save(b, SETTINGS, target), refused, "another photo, the same path");
  assert.deepEqual(await w.prep.save(a, SETTINGS, target), refused, "the same photo, the same path");
  if (process.platform !== "linux") assert.deepEqual(await w.prep.save(b, SETTINGS, target.toUpperCase()), refused, "the same path in capitals");
  assert.equal(w.engine.calls.length, 1, "the engine was asked once");
  // A save to another file goes on meanwhile.
  const other = w.prep.save(b, SETTINGS, join(folder, "other.png"));
  const otherCall = await called(w, 2);
  writeFileSync(otherCall.args.part as string, "two");
  otherCall.resolve({ width: 400, height: 300 });
  assert.deepEqual(await other, { saved: join(folder, "other.png") });
  writeFileSync(call.args.part as string, "one");
  call.resolve({ width: 400, height: 300 });
  assert.deepEqual(await first, { saved: target });
  assert.equal(readFileSync(target, "utf8"), "one");
  // Written: the name is free again.
  const again = w.prep.save(b, SETTINGS, target);
  const next = await called(w, 3);
  writeFileSync(next.args.part as string, "three");
  next.resolve({ width: 400, height: 300 });
  assert.deepEqual(await again, { saved: target });
  // A save that failed frees its name too.
  const failing = w.prep.save(a, SETTINGS, target);
  (await called(w, 4)).reject(new RetouchError("failed", "No."));
  assert.deepEqual(await failing, { error: "No." });
  const retry = w.prep.save(a, SETTINGS, target);
  const last = await called(w, 5);
  writeFileSync(last.args.part as string, "four");
  last.resolve({ width: 400, height: 300 });
  assert.deepEqual(await retry, { saved: target });
  assert.deepEqual(partsIn(folder), []);
}));

test("a part file that can't be removed at once is removed once more after a short wait", () => {
  const tries: string[] = [];
  return setup(async (w) => {
    const id = w.photo("a.jpg");
    const target = join(w.dir, "m.png");
    const saved = w.prep.save(id, SETTINGS, target);
    const call = await called(w, 1);
    writeFileSync(call.args.part as string, "hal");
    call.reject(new RetouchError("failed", "No."));
    assert.deepEqual(await saved, { error: "No." });
    assert.equal(tries.length, 2, "tried twice");
    assert.equal(tries[0], call.args.part);
    assert.equal(tries[1], call.args.part);
    assert.equal(existsSync(call.args.part as string), false);
    assert.deepEqual(w.logs, [], "removed the second time: nothing to report");
  }, {
    retryWaitMs: 1,
    remove: async (path) => {
      tries.push(path);
      if (tries.length === 1) throw Object.assign(new Error("locked"), { code: "EBUSY" });
      rmSync(path, { force: true });
    },
  })();
});

test("a part file that stays locked is tried twice, then reported", setup(async (w) => {
  const id = w.photo("a.jpg");
  const saved = w.prep.save(id, SETTINGS, join(w.dir, "m.png"));
  const call = await called(w, 1);
  call.reject(new RetouchError("failed", "No."));
  assert.deepEqual(await saved, { error: "No." });
  assert.equal(w.logs.filter((l) => l[0] === "Could not delete a part file:").length, 1);
}, { retryWaitMs: 1, remove: async () => { throw Object.assign(new Error("locked"), { code: "EBUSY" }); } }));

test("an unknown photo can't be saved", setup(async (w) => {
  await assert.rejects(
    w.prep.save("00000000-0000-4000-8000-000000000000", DEFAULT_SKIN_MASK, join(w.dir, "m.png")), { code: "invalid" },
  );
}));

test("the chosen name always ends in .png; a name with .png added never replaces a file the system did not ask about", setup(async (w) => {
  const at = (name: string) => join(w.dir, name);
  for (const name of ["mask.png", "Mask.PNG", "a.b.Png"]) assert.deepEqual(await maskTarget(at(name)), { target: at(name) });
  for (const name of ["mask", "photo.jpg", "mask.png.tif", "apng"]) {
    assert.deepEqual(await maskTarget(at(name)), { target: at(`${name}.png`) });
  }
  writeFileSync(at("mask.png"), "older mask");
  mkdirSync(at("photo.jpg.png"));
  assert.deepEqual(await maskTarget(at("mask.png")), { target: at("mask.png") }); // the save dialog asked about this one
  assert.deepEqual(await maskTarget(at("mask")), { error: "There is already a file named “mask.png”. Choose another name." });
  assert.deepEqual(await maskTarget(at("photo.jpg")), { error: "There is already a file named “photo.jpg.png”. Choose another name." });
  assert.equal(readFileSync(at("mask.png"), "utf8"), "older mask");
}));

test("the default file name is the photo's name without its extension, then _SkinMask.png", () => {
  assert.equal(skinMaskFileName("IMG_1.jpg"), "IMG_1_SkinMask.png");
  assert.equal(skinMaskFileName("Anna.final.TIF"), "Anna.final_SkinMask.png");
  assert.equal(skinMaskFileName("no extension"), "no extension_SkinMask.png");
  assert.equal(skinMaskFileName(".jpg"), ".jpg_SkinMask.png");
});

// ---------------------------------------------------------------- .urxm

const URXM_KEY = Buffer.alloc(32, 7); // A test key, never the real one.

/** Makes a photo of the world a .urxm photo, not decrypted yet; returns the bytes of the TIFF inside. */
const asUrxm = async (w: World, id: string): Promise<Buffer> => {
  const plain = Buffer.concat([Buffer.from("II*\0"), randomBytes(1024)]);
  const tiff = join(w.dir, "plain.tif");
  writeFileSync(tiff, plain);
  const { path } = w.library.photo(id)!;
  rmSync(path);
  await encryptFile(tiff, path, {
    key: URXM_KEY,
    header: { profile: "srgb", width: 400, height: 300, bits: 8, sha256: createHash("sha256").update(plain).digest("hex"), app: "9.9.9-test" },
  });
  w.library.updatePhoto(id, { format: "urxm" });
  return plain;
};

test("a .urxm photo's skin is found and its mask saved from its decrypted TIFF, made again when it is missing", setup(async (w) => {
  const id = w.photo("a.urxm");
  const plain = await asUrxm(w, id);
  const tif = join(w.cacheDir, id, "opened.tif");
  const opened = w.prep.open(id);
  const find = await called(w, 1);
  assert.equal(find.args.source, tif);
  assert.deepEqual(readFileSync(tif), plain);
  find.resolve(ready());
  assert.equal((await opened).state, "ready");

  rmSync(tif);
  const target = join(w.dir, "mask.png");
  const saved = w.prep.save(id, DEFAULT_SKIN_MASK, target);
  const save = await called(w, 2);
  assert.equal(save.args.source, tif);
  assert.deepEqual(readFileSync(tif), plain);
  writeFileSync(String(save.args.part), "png");
  save.resolve({});
  assert.deepEqual(await saved, { saved: target });
}, { urxmKey: () => URXM_KEY }));

test("a mask of a .urxm photo whose file is gone says so, and no part file is left", setup(async (w) => {
  const id = w.photo("a.urxm");
  await asUrxm(w, id);
  rmSync(w.library.photo(id)!.path);
  assert.deepEqual(await w.prep.save(id, DEFAULT_SKIN_MASK, join(w.dir, "mask.png")), {
    error: "The original isn’t where it was. Use Find… to show where it is now.",
  });
  assert.deepEqual(partsIn(w.dir), []);
  assert.equal(w.engine.calls.length, 0);
}, { urxmKey: () => URXM_KEY }));
