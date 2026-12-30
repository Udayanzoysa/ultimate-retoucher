import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { mock, test } from "node:test";
import type { DevelopResult, EngineLike, ExportResult, RequestOptions } from "../src/main/engine.ts";
import { RetouchError } from "../src/main/errors.ts";
import { Exporter, freeName, placeFile, type ExportGate, type ExporterOptions } from "../src/main/exporter.ts";
import { Library } from "../src/main/library.ts";
import { DeviceKey } from "../src/main/licence/device-key.ts";
import { Licence, type ExportKind } from "../src/main/licence/licence.ts";
import { LicenceStore, type SpendEntry } from "../src/main/licence/licence-store.ts";
import { ServerError, type ServerLike } from "../src/main/licence/server.ts";
import { poolOf } from "./export-world.ts";
import { FakeLicenceServer, fakeBox } from "./licence-fixtures.ts";
import type { ExportRow, PhotoChange, PhotoRow } from "../src/main/library.ts";
import { saveBackQuestion } from "../src/main/questions.ts";
import { RawCopies } from "../src/main/raw-copies.ts";
import { READY_MADE } from "../src/main/templates.ts";
import { urxmPartFor } from "../src/main/urxm-export.ts";
import { encryptFile, readHeader, verifyFile } from "../src/main/urxm.ts";
import type { Template, TemplateBody } from "../src/shared/contract.ts";
import { DEFAULT_RECIPE, NOTHING_REPORTED, RAW_WORDS, type RawRecipe } from "../src/shared/raw.ts";
import { parseRetouch, type RetouchSettings } from "../src/shared/retouch.ts";

const MISSING = "The original isn’t where it was. Use Find… to show where it is now.";
const STOPPED = "The image engine stopped. Try again.";
const NOT_LIGHTROOM = "Save back works only for photos sent from Lightroom.";
const SAVE_BACK_ONLY = "Save back works with TIFF and PSD files from Lightroom.";
const LIGHTROOM_GONE = "Lightroom’s copy isn’t there anymore. Export the photo instead.";
const LIGHTROOM_CHANGED = "Lightroom’s copy changed after it was sent here. Send it again with Edit In.";
const MORE_THAN_10 = "More than 10 photos: the folder is shown instead of opening them in Photoshop.";
const NO_PHOTOSHOP = "Photoshop isn’t installed on this computer. Your exported photos are saved.";
const PART = /^\..+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.part$/;

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

type ExportArgs = {
  source: string; part: string; template?: TemplateBody; saveBack?: boolean; retouch?: { settings: RetouchSettings; cacheDir: string };
  /** A develop's: the RAW, the folder it writes in and the recipe. */
  path?: string; cacheDir?: string; recipe?: RawRecipe;
};
type Call = { cmd: string; args: ExportArgs; options: RequestOptions };
/** What the stub does for one call: answer, crash after writing half a part, wait for a cancel, or run a hook first. */
type Act = "ok" | "crash" | "hang" | ((call: Call) => void);

/** An engine that "exports" by writing `out:` plus the source's bytes to the part file, a moment later. */
class StubEngine implements EngineLike {
  calls: Call[] = [];
  /** What to do for each call, by its number from 0; missing means "ok". */
  plan: Act[] = [];
  /** The file type the engine reports for its results. */
  format: ExportResult["format"] = undefined;
  running = 0;
  mostAtOnce = 0;
  private waiters: { count: number; resolve: () => void }[] = [];
  /** The refusal the next develop gives, after making its folder. */
  failDevelop: RetouchError | null = null;
  /** The recipe a develop answers with, when it is not the one it was sent. */
  answerRecipe: RawRecipe | null = null;

  async request<T>(cmd: string, args: object, options: RequestOptions = {}): Promise<T> {
    const call: Call = { cmd, args: args as ExportArgs, options };
    this.calls.push(call);
    for (const w of this.waiters.filter((w) => this.calls.length >= w.count)) w.resolve();
    const act = this.plan[this.calls.length - 1] ?? "ok";
    this.running += 1;
    this.mostAtOnce = Math.max(this.mostAtOnce, this.running);
    try {
      await new Promise((resolve) => setImmediate(resolve));
      if (cmd === "develop") return this.develop(call) as T;
      const { source, part } = call.args;
      if (act === "crash") {
        writeFileSync(part, "hal"); // a killed engine leaves its part behind
        throw new RetouchError("engine_stopped", STOPPED);
      }
      if (act === "hang") {
        writeFileSync(part, "partial");
        await new Promise((_, reject) => {
          const cancel = () => reject(new RetouchError("cancelled", "Cancelled."));
          if (options.signal?.aborted) cancel();
          options.signal?.addEventListener("abort", cancel, { once: true });
        });
      }
      if (typeof act === "function") act(call);
      const bytes = Buffer.concat([Buffer.from("out:"), readFileSync(source)]);
      writeFileSync(part, bytes);
      const result: ExportResult = { width: 40, height: 30, bits: 8, bytes: bytes.length, sha256: sha256(bytes), ...(this.format ? { format: this.format } : {}) };
      return result as T;
    } finally {
      this.running -= 1;
    }
  }

  /** Writes `developed.tif` and `developed.json` in the given folder, as the engine does, and answers. */
  private develop(call: Call): DevelopResult {
    const { path, cacheDir, recipe } = call.args;
    mkdirSync(cacheDir!, { recursive: true });
    if (this.failDevelop) {
      const failure = this.failDevelop;
      this.failDevelop = null;
      throw failure;
    }
    const recipeKey = keyOf(recipe!);
    const developed = join(cacheDir!, "developed.tif");
    const tif = Buffer.from(`tif:${JSON.stringify(recipe)}`);
    writeFileSync(developed, tif);
    writeFileSync(join(cacheDir!, "developed.json"), JSON.stringify({ recipeKey, sha256: sha256(readFileSync(path!)), width: 40, height: 30, bytes: tif.length }));
    return {
      format: "raw", camera: { make: "Canon", model: "Canon EOS R6" }, profiles: [], width: 40, height: 30, bits: 16, profile: "ProPhoto RGB",
      sha256: sha256(readFileSync(path!)), size: readFileSync(path!).length, recipe: this.answerRecipe ?? recipe!, recipeKey,
      screen: join(cacheDir!, "screen.jpg"), thumb: join(cacheDir!, "thumb.jpg"), developed, developedBytes: tif.length, reused: false,
      wb: { temp: 5122, tint: -3, source: "camera" }, asShot: { temp: 5122, tint: -3 }, profileUsed: "neutral", profileFallback: false,
    };
  }

  /** Resolves once the engine has been asked `count` times. */
  asked(count: number): Promise<void> {
    if (this.calls.length >= count) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push({ count, resolve }));
  }
}

/** A licence that allows everything. */
const OPEN_GATE: ExportGate = { ensureForExport: async () => {}, recordSpend: async () => {}, batchFinished: () => {} };

/** Records every call to the licence, then asks `inner`; refuses, fails a spend or runs a hook when told to. */
class RecordingGate implements ExportGate {
  calls: { what: string; photoKey?: string }[] = [];
  spends: SpendEntry[] = [];
  finished = 0;
  refuse: Error | null = null;
  spendError: Error | null = null;
  onSpend: (() => void) | null = null;
  private readonly inner: ExportGate;
  constructor(inner: ExportGate) {
    this.inner = inner;
  }

  async ensureForExport(kind: ExportKind, photoKey: string, running: string[]): Promise<void> {
    this.calls.push({ what: `ensure:${kind}`, photoKey });
    if (this.refuse) throw this.refuse;
    await this.inner.ensureForExport(kind, photoKey, running);
  }

  async recordSpend(entry: SpendEntry): Promise<void> {
    this.calls.push({ what: "spend", photoKey: entry.photoKey });
    this.onSpend?.();
    if (this.spendError) throw this.spendError;
    await this.inner.recordSpend(entry);
    this.spends.push(entry);
  }

  batchFinished(): void {
    this.finished += 1;
    this.inner.batchFinished();
  }
}

type World = {
  dir: string;
  library: Library;
  engine: StubEngine;
  exporter: Exporter;
  gate: RecordingGate;
  sessionId: string;
  changes: string[];
  after: [string, string[]][];
  notices: [string, string[]][];
  logs: unknown[][];
  statfsCalls: string[];
  /** What afterExport answers, or "throw". */
  photoshop: "done" | "missing" | "throw";
  /** Free bytes the stub statfs reports; null uses the real statfs. */
  free: number | null;
  /** The photos `onRawUsed` was called with. */
  rawUsed: string[];
};

function setup(run: (w: World) => Promise<void>, o: { free?: number; licence?: ExportGate; exporter?: Partial<ExporterOptions> } = {}) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ur-exporter-"));
    const library = new Library(join(dir, "sessions.sqlite"));
    try {
      const w = {
        dir, library, engine: new StubEngine(), sessionId: library.addSession("Test", "folder").id, gate: new RecordingGate(o.licence ?? OPEN_GATE),
        changes: [], after: [], notices: [], logs: [], statfsCalls: [], photoshop: "done", free: o.free ?? null, rawUsed: [],
      } as Omit<World, "exporter"> as World;
      w.exporter = new Exporter({
        library,
        cacheDir: join(dir, "cache"),
        pool: poolOf(w.engine),
        licence: w.gate,
        onChange: (id) => w.changes.push(id),
        onRawUsed: (id) => w.rawUsed.push(id),
        afterExport: async (action, files) => {
          w.after.push([action, files]);
          if (w.photoshop === "throw") throw new Error("shell failed");
          return action === "photoshop" ? w.photoshop : "done";
        },
        notify: (title, lines) => w.notices.push([title, lines]),
        log: (...args: unknown[]) => w.logs.push(args),
        ...(o.free === undefined ? {} : {
          statfs: async (folder: string) => {
            w.statfsCalls.push(folder);
            return { bavail: w.free ?? 0, bsize: 1 };
          },
        }),
        ...o.exporter,
      });
      await run(w);
      await w.exporter.idle();
    } finally {
      library.close();
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

/** A photo file and its ready library row, with its fingerprint as the importer gives it. */
function photo(w: World, folder: string, name: string, text: string = name, change: PhotoChange = {}): PhotoRow {
  mkdirSync(folder, { recursive: true });
  const path = join(folder, name);
  writeFileSync(path, text);
  const row = w.library.addPhoto(w.sessionId, path, name);
  const format = name.endsWith(".tif") ? "tiff" : name.endsWith(".psd") ? "psd" : "jpeg";
  w.library.updatePhoto(row.id, { status: "ready", format, width: 40, height: 30, bits: 8, sha256: sha256(Buffer.from(text)), ...change });
  return w.library.photo(row.id)!;
}

/** A Lightroom photo: Lightroom's copy in `folder`, and the snapshot the app reads. Its sha256 is the copy's, as it arrived. */
function lightroomPhoto(w: World, folder: string, name: string, format = "tiff"): PhotoRow {
  const row = photo(w, folder, name, `lightroom ${name}`, { format, bits: 16, sha256: sha256(Buffer.from(`lightroom ${name}`)) });
  const snapshot = join(w.dir, "snapshots", row.id, name);
  mkdirSync(dirname(snapshot), { recursive: true });
  writeFileSync(snapshot, `snapshot ${name}`);
  w.library.updatePhoto(row.id, { snapshotPath: snapshot });
  return w.library.photo(row.id)!;
}

/** The stub's recipe key: 16 hex digits of the recipe's SHA-256. */
const keyOf = (recipe: RawRecipe) => sha256(Buffer.from(JSON.stringify(recipe))).slice(0, 16);

/** A RAW photo with this recipe, and its working copy in the cache as `develop` left it for `copyOf` (the recipe by default). */
function rawPhoto(w: World, folder: string, name: string, recipe: RawRecipe, copyOf: RawRecipe = recipe): PhotoRow {
  const row = photo(w, folder, name, `raw ${name}`, { format: "raw", bits: 16, sha256: sha256(Buffer.from(`raw ${name}`)) });
  setRecipe(w, row.id, recipe);
  writeWorkingCopy(w, row.id, copyOf);
  return w.library.photo(row.id)!;
}
const setRecipe = (w: World, id: string, recipe: RawRecipe) => w.library.setRaw(id, {
  ...NOTHING_REPORTED, recipe, recipeKey: keyOf(recipe), camera: { make: "Canon", model: "Canon EOS R6" }, profiles: [], state: "ready", message: null,
});
function writeWorkingCopy(w: World, id: string, recipe: RawRecipe): void {
  const folder = join(w.dir, "cache", id);
  mkdirSync(folder, { recursive: true });
  const tif = Buffer.from(`tif:${JSON.stringify(recipe)}`);
  writeFileSync(join(folder, "developed.tif"), tif);
  writeFileSync(join(folder, "developed.json"), JSON.stringify({ recipeKey: keyOf(recipe), sha256: "0".repeat(64), width: 40, height: 30, bytes: tif.length }));
}
const RECIPE_A: RawRecipe = structuredClone(DEFAULT_RECIPE);
const RECIPE_B: RawRecipe = { ...DEFAULT_RECIPE, wb: { mode: "cloudy" }, light: { ...DEFAULT_RECIPE.light, exposure: 0.5 } };
const EXPORT_FOLDER = /^export-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const template = (id: string, change: Partial<TemplateBody> = {}): Template => {
  const ready = READY_MADE.find((t) => t.id === id)!;
  return { ...ready, body: { ...ready.body, ...change } };
};
const CLIENT = "ready-client-jpeg"; // _Final, JPEG
const WEB = "ready-web-srgb-2048"; // _Web, JPEG

/** The rows of a batch in queue order. */
const rows = (w: World, batchId: string): ExportRow[] =>
  w.library.exports(w.sessionId).filter((r) => r.batchId === batchId).reverse();

/** Waits until `done` is true, for 5 seconds at most. */
async function until(done: () => boolean): Promise<void> {
  for (const end = Date.now() + 5000; !done(); ) {
    if (Date.now() > end) throw new Error("Waited too long.");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

const text = (path: string) => readFileSync(path, "utf8");
const parts = (folder: string) => readdirSync(folder).filter((name) => name.endsWith(".part"));

test("exports each photo beside its original with the template's name", setup(async (w) => {
  const folder = join(w.dir, "Zoë Зоя 写真");
  const one = photo(w, folder, "IMG_1.tif", "one");
  const two = photo(w, folder, "IMG_2.jpg", "two");
  const three = lightroomPhoto(w, join(w.dir, "Lightroom"), "IMG_3-Edit.tif");
  const client = template(CLIENT);

  const batchId = w.exporter.exportPhotos([one.id, two.id, three.id], client, "local");
  await w.exporter.idle();

  const done = rows(w, batchId);
  assert.deepEqual(done.map((r) => r.status), ["done", "done", "done"]);
  assert.deepEqual(done.map((r) => r.targetPath), [
    join(folder, "IMG_1_Final.jpg"), join(folder, "IMG_2_Final.jpg"), join(w.dir, "Lightroom", "IMG_3-Edit_Final.jpg"),
  ]);
  assert.equal(text(join(folder, "IMG_1_Final.jpg")), "out:one");
  assert.equal(text(join(folder, "IMG_2_Final.jpg")), "out:two");
  // A Lightroom photo is exported from its snapshot, beside Lightroom's copy.
  assert.equal(text(join(w.dir, "Lightroom", "IMG_3-Edit_Final.jpg")), "out:snapshot IMG_3-Edit.tif");
  for (const row of done) {
    assert.equal(row.sha256, sha256(readFileSync(row.targetPath!)));
    assert.equal(row.partPath, null);
    assert.equal(row.message, null);
    assert.ok(row.finishedAt);
    assert.equal(row.templateId, CLIENT);
    assert.deepEqual(row.template, client.body);
  }

  assert.deepEqual(w.engine.calls.map((c) => c.args.source), [one.path, two.path, three.snapshotPath]);
  for (const [i, call] of w.engine.calls.entries()) {
    assert.equal(call.cmd, "export");
    assert.equal(call.options.priority, "background");
    assert.ok(call.options.signal);
    assert.deepEqual(call.args.template, client.body);
    assert.equal(call.args.saveBack, undefined);
    assert.equal(dirname(call.args.part), dirname(done[i]!.targetPath!));
    assert.match(basename(call.args.part), PART);
    assert.ok(basename(call.args.part).startsWith(`.${basename(done[i]!.targetPath!)}.`));
  }
  assert.deepEqual(readdirSync(folder).sort(), ["IMG_1.tif", "IMG_1_Final.jpg", "IMG_2.jpg", "IMG_2_Final.jpg"]);
  assert.equal(text(one.path), "one");
  assert.equal(text(two.path), "two");
  assert.equal(text(three.path), "lightroom IMG_3-Edit.tif");
  assert.ok(done.every((r) => w.changes.includes(r.id)));
  assert.deepEqual(w.after, []);
  assert.deepEqual(w.logs, []);
}));

test("same names in one batch both save", setup(async (w) => {
  const out = join(w.dir, "out");
  mkdirSync(out);
  const a = photo(w, join(w.dir, "A"), "IMG_1.tif", "from A");
  const b = photo(w, join(w.dir, "B"), "IMG_1.tif", "from B");

  const batchId = w.exporter.exportPhotos([a.id, b.id], template(CLIENT, { folder: { mode: "chosen", path: out } }), "local");
  await w.exporter.idle();

  assert.deepEqual(rows(w, batchId).map((r) => [r.status, r.targetPath]), [
    ["done", join(out, "IMG_1_Final.jpg")],
    ["done", join(out, "IMG_1_Final-2.jpg")],
  ]);
  assert.equal(text(join(out, "IMG_1_Final.jpg")), "out:from A");
  assert.equal(text(join(out, "IMG_1_Final-2.jpg")), "out:from B");
  assert.deepEqual(readdirSync(out).sort(), ["IMG_1_Final-2.jpg", "IMG_1_Final.jpg"]);
}));

test("an existing file is never replaced", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg", "new");
  writeFileSync(join(folder, "IMG_1_Web.jpg"), "old");

  const batchId = w.exporter.exportPhotos([one.id], template(WEB), "local");
  await w.exporter.idle();

  assert.equal(rows(w, batchId)[0]!.targetPath, join(folder, "IMG_1_Web-2.jpg"));
  assert.equal(text(join(folder, "IMG_1_Web.jpg")), "old");
  assert.equal(text(join(folder, "IMG_1_Web-2.jpg")), "out:new");

  // placeFile on its own: a taken name moves on to the next one, and the part file is gone afterwards.
  const part = join(folder, `.IMG_1_Web.jpg.${randomUUID()}.part`);
  writeFileSync(part, "placed");
  assert.equal(await placeFile(part, join(folder, "IMG_1_Web.jpg")), join(folder, "IMG_1_Web-3.jpg"));
  assert.equal(text(join(folder, "IMG_1_Web-3.jpg")), "placed");
  assert.equal(existsSync(part), false);

  // A name that turns out taken at the last moment (EEXIST from the link) is skipped too.
  writeFileSync(part, "raced");
  const blind = { taken: new Set<string>(), exists: async () => false };
  assert.equal(await placeFile(part, join(folder, "IMG_1_Web.jpg"), blind), join(folder, "IMG_1_Web-4.jpg"));
  assert.equal(text(join(folder, "IMG_1_Web.jpg")), "old");
  assert.equal(text(join(folder, "IMG_1_Web-2.jpg")), "out:new");
  assert.equal(text(join(folder, "IMG_1_Web-3.jpg")), "placed");
  assert.equal(text(join(folder, "IMG_1_Web-4.jpg")), "raced");
  assert.equal(existsSync(part), false);
}));

// Drives without hard links (FAT32, exFAT, some network shares) are simulated by making fs.link fail.
test("placeFile renames where hard links are not supported, but never onto a file", setup(async (w) => {
  const folder = join(w.dir, "usb");
  mkdirSync(folder);
  writeFileSync(join(folder, "IMG_1_Final.jpg"), "old");
  for (const [round, code] of ["EPERM", "ENOTSUP", "EXDEV", "EISDIR"].entries()) {
    const link = mock.method(fs, "link", async () => {
      throw Object.assign(new Error(`${code}: no hard links here`), { code });
    });
    const rename = mock.method(fs, "rename");
    try {
      const part = join(folder, `.IMG_1_Final.jpg.${randomUUID()}.part`);
      writeFileSync(part, code);
      // The name rule is told nothing is taken; the rename still checks the disk first.
      const blind = { taken: new Set<string>(), exists: async () => false };
      const placed = await placeFile(part, join(folder, "IMG_1_Final.jpg"), blind);
      assert.equal(text(placed), code);
      assert.notEqual(placed, join(folder, "IMG_1_Final.jpg"));
      assert.equal(existsSync(part), false);
      // A link was tried onto IMG_1_Final.jpg, each earlier round's file and the free name; only the free name got the rename.
      assert.equal(link.mock.callCount(), round + 2);
      assert.deepEqual(rename.mock.calls.map((c) => c.arguments), [[part, placed]]);
    } finally {
      link.mock.restore();
      rename.mock.restore();
    }
  }
  assert.equal(text(join(folder, "IMG_1_Final.jpg")), "old");
  assert.deepEqual(readdirSync(folder).sort(), [
    "IMG_1_Final-2.jpg", "IMG_1_Final-3.jpg", "IMG_1_Final-4.jpg", "IMG_1_Final-5.jpg", "IMG_1_Final.jpg",
  ]);
}));

test("freeName skips taken names and gives up after -9999", async () => {
  const folder = join(tmpdir(), "nowhere");
  const taken = new Set([join(folder, "a.jpg"), join(folder, "a-2.jpg")]);
  const onDisk = new Set([join(folder, "a-3.jpg")]);
  assert.equal(await freeName(folder, "a.jpg", taken, async (p) => onDisk.has(p)), join(folder, "a-4.jpg"));
  const asked: string[] = [];
  await assert.rejects(
    freeName(folder, "a.jpg", new Set(), async (p) => { asked.push(p); return true; }),
    (error: RetouchError) => error.code === "no_free_name" && error.message === "There’s no free name for this file in that folder.",
  );
  assert.equal(asked.length, 9999);
  assert.equal(asked.at(-1), join(folder, "a-9999.jpg"));
});

test("an original is never a target", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg", "original");
  // A photo of another session sits at IMG_1-2.jpg but is not on disk right now: its path is still taken.
  const other = w.library.addSession("Other", "folder");
  w.library.addPhoto(other.id, join(folder, "IMG_1-2.jpg"), "IMG_1-2.jpg");

  const batchId = w.exporter.exportPhotos([one.id], template(CLIENT, { suffix: "" }), "local");
  await w.exporter.idle();

  assert.equal(rows(w, batchId)[0]!.targetPath, join(folder, "IMG_1-3.jpg"));
  assert.equal(text(one.path), "original");
  assert.equal(text(join(folder, "IMG_1-3.jpg")), "out:original");
  assert.equal(existsSync(join(folder, "IMG_1-2.jpg")), false);
}));

test("engine crash fails one item and the batch goes on", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const ids = ["IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg"].map((name) => photo(w, folder, name).id);
  w.engine.plan = ["ok", "crash", "ok"];

  const batchId = w.exporter.exportPhotos(ids, template(CLIENT), "local");
  await w.exporter.idle();

  const [one, two, three] = rows(w, batchId);
  assert.deepEqual([one!.status, two!.status, three!.status], ["done", "failed", "done"]);
  assert.equal(two!.message, STOPPED);
  assert.equal(two!.targetPath, null);
  assert.equal(two!.partPath, null);
  assert.ok(two!.finishedAt);
  assert.equal(w.engine.calls.length, 3);
  assert.deepEqual(parts(folder), []);
  assert.deepEqual(readdirSync(folder).sort(), ["IMG_1.jpg", "IMG_1_Final.jpg", "IMG_2.jpg", "IMG_3.jpg", "IMG_3_Final.jpg"]);
}));

test("missing original fails with its reason", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const marked = photo(w, folder, "IMG_1.jpg", "one", { status: "missing", message: MISSING });
  const vanished = photo(w, folder, "IMG_2.jpg");
  rmSync(vanished.path);
  const fine = photo(w, folder, "IMG_3.jpg", "three");

  const batchId = w.exporter.exportPhotos([marked.id, vanished.id, fine.id], template(CLIENT), "local");
  await w.exporter.idle();

  assert.deepEqual(rows(w, batchId).map((r) => [r.status, r.message]), [
    ["failed", MISSING], ["failed", MISSING], ["done", null],
  ]);
  assert.deepEqual(w.engine.calls.map((c) => c.args.source), [fine.path]);
  assert.deepEqual(parts(folder), []);
}));

test("not enough space", setup(async (w) => {
  const folder = join(w.dir, "Zoë");
  const one = photo(w, folder, "IMG_1.jpg", "one", { width: 4000, height: 3000 });
  w.free = 1_000_000; // a 4000 × 3000 JPEG needs about 40 MB

  const first = w.exporter.exportPhotos([one.id], template(CLIENT), "local");
  await w.exporter.idle();

  const [row] = rows(w, first);
  assert.equal(row!.status, "failed");
  assert.equal(row!.message, "There isn’t enough free space in “Zoë”.");
  assert.equal(row!.partPath, null);
  assert.deepEqual(w.engine.calls, []);
  assert.deepEqual(w.statfsCalls, [folder]);
  assert.deepEqual(readdirSync(folder), ["IMG_1.jpg"]);

  w.free = 100_000_000;
  const second = w.exporter.exportPhotos([one.id], template(CLIENT), "local");
  await w.exporter.idle();
  assert.equal(rows(w, second)[0]!.status, "done");
}, { free: 0 }));

test("retry runs a failed item with its frozen template", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const ids = ["IMG_1.jpg", "IMG_2.jpg"].map((name) => photo(w, folder, name).id);
  const saved = w.library.saveTemplate({ id: randomUUID(), name: "Numbered", body: template(CLIENT, { suffix: "_A", addNumber: true }).body });
  w.engine.plan = ["ok", "crash"];

  const batchId = w.exporter.exportPhotos(ids, { id: saved.id, name: saved.name, readyMade: false, version: 1, body: saved.body }, "local");
  await w.exporter.idle();
  const failed = rows(w, batchId)[1]!;
  assert.equal(failed.status, "failed");

  // The customer changes the template meanwhile: the retry still uses the body frozen on the row.
  w.library.saveTemplate({ id: saved.id, name: "Numbered", body: { ...saved.body, suffix: "_B", quality: 50 } });
  await w.exporter.retry(failed.id);
  await w.exporter.idle();

  const after = rows(w, batchId);
  assert.equal(after.length, 2);
  assert.equal(after[1]!.id, failed.id);
  assert.equal(after[1]!.status, "done");
  assert.equal(after[1]!.message, null);
  assert.equal(after[1]!.targetPath, join(folder, "IMG_2_A_002.jpg"));
  assert.deepEqual(w.engine.calls[2]!.args.template, saved.body);
  assert.deepEqual(readdirSync(folder).sort(), ["IMG_1.jpg", "IMG_1_A_001.jpg", "IMG_2.jpg", "IMG_2_A_002.jpg"]);

  // A done item is not run again.
  await w.exporter.retry(failed.id);
  await w.exporter.idle();
  assert.equal(w.engine.calls.length, 3);
}));

test("retry all runs every failed or stopped item of the batch again, on the same rows", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const ids = ["IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg", "IMG_4.jpg"].map((name) => photo(w, folder, name).id);
  const saved = w.library.saveTemplate({ id: randomUUID(), name: "Numbered", body: template(CLIENT, { suffix: "_A", addNumber: true, after: "folder" }).body });
  w.engine.plan = ["crash", "ok", "crash"];
  const batchId = w.exporter.exportPhotos(ids, { id: saved.id, name: saved.name, readyMade: false, version: 1, body: saved.body }, "local");
  await w.engine.asked(3);
  w.exporter.cancel(rows(w, batchId)[3]!.id); // the last one, still waiting
  await w.exporter.idle();
  w.engine.plan.push("crash");
  const other = w.exporter.exportPhotos([ids[0]!], template(WEB), "local"); // another batch, failed too: left alone
  await w.exporter.idle();
  assert.deepEqual(rows(w, batchId).map((r) => r.status), ["failed", "done", "failed", "stopped"]);
  assert.equal(rows(w, other)[0]!.status, "failed");
  const before = rows(w, batchId).map((r) => r.id);
  w.after.length = 0;

  await w.exporter.retryBatch(batchId);
  await w.exporter.idle();

  const after = rows(w, batchId);
  assert.deepEqual(after.map((r) => r.id), before);
  assert.deepEqual(after.map((r) => [r.status, r.message]), [["done", null], ["done", null], ["done", null], ["done", null]]);
  assert.deepEqual(after.map((r) => basename(r.targetPath!)), ["IMG_1_A_001.jpg", "IMG_2_A_002.jpg", "IMG_3_A_003.jpg", "IMG_4_A_004.jpg"]);
  assert.deepEqual(w.engine.calls.slice(4).map((c) => basename(c.args.source)), ["IMG_1.jpg", "IMG_3.jpg", "IMG_4.jpg"]);
  assert.equal(rows(w, other)[0]!.status, "failed");
  // The batch's action runs once, for the files the retry made.
  assert.deepEqual(w.after, [["folder", [after[0]!.targetPath!, after[2]!.targetPath!, after[3]!.targetPath!]]]);

  // Nothing is left to retry: nothing runs again.
  await w.exporter.retryBatch(batchId);
  await w.exporter.retryBatch(randomUUID());
  await w.exporter.idle();
  assert.equal(w.engine.calls.length, 7);
}));

test("cancel stops a waiting item", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const ids = ["IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg"].map((name) => photo(w, folder, name).id);
  w.engine.plan = ["hang"];

  const batchId = w.exporter.exportPhotos(ids, template(CLIENT), "local");
  await w.engine.asked(1);
  const [running, waiting] = rows(w, batchId);
  assert.equal(running!.status, "working");
  assert.match(basename(running!.partPath!), PART);

  w.exporter.cancel(waiting!.id);
  assert.deepEqual([w.library.export(waiting!.id)!.status, w.library.export(waiting!.id)!.message], ["stopped", "Cancelled."]);
  w.exporter.cancel(running!.id);
  await w.exporter.idle();

  assert.deepEqual(rows(w, batchId).map((r) => [r.status, r.message]), [
    ["stopped", "Cancelled."], ["stopped", "Cancelled."], ["done", null],
  ]);
  assert.equal(w.library.export(running!.id)!.partPath, null);
  assert.deepEqual(w.engine.calls.map((c) => basename(c.args.source)), ["IMG_1.jpg", "IMG_3.jpg"]);
  assert.equal(w.engine.calls[0]!.options.signal!.aborted, true);
  assert.deepEqual(parts(folder), []);
  assert.deepEqual(readdirSync(folder).sort(), ["IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg", "IMG_3_Final.jpg"]);
}));

test("batches run one item at a time, in the order they were queued", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const ids = ["IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg", "IMG_4.jpg"].map((name) => photo(w, folder, name).id);

  w.exporter.exportPhotos([ids[0]!, ids[1]!], template(CLIENT), "local");
  w.exporter.exportPhotos([ids[2]!, ids[3]!], template(WEB), "local");
  await w.exporter.idle();

  assert.equal(w.engine.mostAtOnce, 1);
  assert.deepEqual(w.engine.calls.map((c) => basename(c.args.source)), ["IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg", "IMG_4.jpg"]);
}));

test("recover makes unfinished items wait again, paused, and removes their part files", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg", "original");
  const body = template(CLIENT).body;
  const [working, waiting, odd, elsewhere, done] = w.library.addExports(randomUUID(), Array.from({ length: 5 }, () => ({
    photoId: one.id, kind: "export" as const, templateId: CLIENT, template: body, retouch: null, raw: null,
  })));
  const part = join(folder, `.IMG_1_Final.jpg.${randomUUID()}.part`);
  writeFileSync(part, "half");
  w.library.updateExport(working!.id, { status: "working", partPath: part });
  // A recorded path that is not a part file of ours is not deleted, nor a part file that no row names. A recorded part
  // in another folder than the photo's is: the photo was moved after it was written.
  w.library.updateExport(odd!.id, { status: "working", partPath: one.path });
  const otherFolder = join(w.dir, "other");
  mkdirSync(otherFolder);
  const moved = join(otherFolder, `.IMG_1_Final.jpg.${randomUUID()}.part`);
  const foreign = join(otherFolder, `.IMG_1_Final.jpg.${randomUUID()}.part`);
  writeFileSync(moved, "half");
  writeFileSync(foreign, "not ours");
  w.library.updateExport(elsewhere!.id, { status: "working", partPath: moved });
  w.library.updateExport(done!.id, { status: "done", targetPath: join(folder, "IMG_1_Final.jpg") });

  await w.exporter.recover();

  for (const row of [working!, waiting!, odd!, elsewhere!]) {
    const now = w.library.export(row.id)!;
    assert.deepEqual([now.status, now.message, now.finishedAt], ["waiting", null, null]);
  }
  assert.equal(existsSync(part), false);
  assert.equal(w.library.export(working!.id)!.partPath, null);
  assert.equal(text(one.path), "original");
  assert.equal(w.library.export(odd!.id)!.partPath, one.path);
  assert.equal(existsSync(moved), false);
  assert.equal(w.library.export(elsewhere!.id)!.partPath, null);
  assert.equal(text(foreign), "not ours");
  assert.equal(w.library.export(done!.id)!.status, "done");
  assert.equal(w.exporter.paused, true);
  assert.deepEqual(w.engine.calls, []);
}));

test("save back replaces Lightroom’s copy and records what was written", setup(async (w) => {
  const lightroom = join(w.dir, "Lightroom Зоя");
  const one = lightroomPhoto(w, lightroom, "IMG_1-Edit.tif");

  const batchId = w.exporter.saveBack([one.id]);
  await w.exporter.idle();

  const [row] = rows(w, batchId);
  assert.equal(row!.kind, "save-back");
  assert.equal(row!.status, "done");
  assert.equal(row!.targetPath, one.path);
  assert.equal(row!.template, null);
  assert.equal(text(one.path), "out:snapshot IMG_1-Edit.tif");
  assert.equal(row!.sha256, sha256(readFileSync(one.path)));
  assert.equal(w.library.photo(one.id)!.savedBackSha256, row!.sha256);
  assert.equal(text(one.snapshotPath!), "snapshot IMG_1-Edit.tif");

  const [call] = w.engine.calls;
  assert.equal(call!.cmd, "export");
  assert.deepEqual(Object.keys(call!.args).sort(), ["part", "saveBack", "source"]);
  assert.equal(call!.args.source, one.snapshotPath);
  assert.equal(call!.args.saveBack, true);
  assert.equal(dirname(call!.args.part), lightroom);
  assert.ok(basename(call!.args.part).startsWith(".IMG_1-Edit.tif."));
  assert.match(basename(call!.args.part), PART);
  assert.equal(call!.options.priority, "background");
  assert.deepEqual(readdirSync(lightroom), ["IMG_1-Edit.tif"]);
  assert.deepEqual(w.after, []);
}));

test("the question of Save back names the very files that are replaced, also an original that arrived like Lightroom’s copy", setup(async (w) => {
  // "Open with" in Windows and Lightroom's Edit in arrive the same way: nothing tells the two apart but their names.
  const copy = lightroomPhoto(w, join(w.dir, "Lightroom"), "IMG_1-Edit.tif");
  const original = lightroomPhoto(w, join(w.dir, "Masters"), "Wedding-001.tif");

  const { detail } = saveBackQuestion(w.exporter.saveBackPhotos([copy.id, original.id]), []);
  const batchId = w.exporter.saveBack([copy.id, original.id]);
  await w.exporter.idle();

  const [, ...named] = detail!.split("\n\n")[0]!.split("\n");
  assert.deepEqual(named, [join(w.dir, "Lightroom"), "•  IMG_1-Edit.tif", join(w.dir, "Masters"), "•  Wedding-001.tif"]);
  assert.deepEqual(rows(w, batchId).map((row) => [row.status, row.targetPath]), [["done", copy.path], ["done", original.path]]);
  assert.equal(text(original.path), "out:snapshot Wedding-001.tif", "the file that was named is the one replaced");
}));

test("a Save back that had replaced Lightroom’s copy when the app crashed is done after recover", setup(async (w) => {
  const one = lightroomPhoto(w, join(w.dir, "Lightroom"), "IMG_1-Edit.tif");
  const [row] = w.library.addExports(randomUUID(), [{ photoId: one.id, kind: "save-back", templateId: null, template: null, retouch: null, raw: null }]);
  writeFileSync(one.path, "out:written");
  const written = sha256(Buffer.from("out:written"));
  w.library.updateExport(row!.id, { status: "working", targetPath: one.path, sha256: written });

  await w.exporter.recover();

  assert.equal(w.library.export(row!.id)!.status, "done");
  assert.equal(w.exporter.paused, false);
  // The next Save back knows the copy as its own.
  const next = w.exporter.saveBack([one.id]);
  await w.exporter.idle();
  assert.equal(rows(w, next)[0]!.status, "done");
}));

test("save back refuses photos that did not come from Lightroom", setup(async (w) => {
  const plain = photo(w, join(w.dir, "photos"), "IMG_1.tif");
  const jpeg = lightroomPhoto(w, join(w.dir, "Lightroom"), "IMG_2-Edit.jpg", "jpeg");
  const good = lightroomPhoto(w, join(w.dir, "Lightroom"), "IMG_3-Edit.psd", "psd");

  assert.throws(() => w.exporter.saveBack([plain.id]), { code: "not_lightroom", message: NOT_LIGHTROOM });
  assert.throws(() => w.exporter.saveBack([jpeg.id]), { message: SAVE_BACK_ONLY });
  assert.throws(() => w.exporter.saveBack([good.id, plain.id]), { code: "not_lightroom" });
  assert.throws(() => w.exporter.saveBack([good.id, jpeg.id]), { message: SAVE_BACK_ONLY });
  // The same checks, without queueing anything: the main process asks the customer in between.
  assert.throws(() => w.exporter.saveBackPhotos([good.id, plain.id]), { code: "not_lightroom", message: NOT_LIGHTROOM });
  assert.throws(() => w.exporter.saveBackPhotos([jpeg.id]), { message: SAVE_BACK_ONLY });
  const urxm = lightroomPhoto(w, join(w.dir, "Lightroom"), "IMG_4-Edit.urxm", "urxm");
  assert.throws(() => w.exporter.saveBackPhotos([urxm.id]), { message: SAVE_BACK_ONLY });
  assert.deepEqual(w.exporter.saveBackPhotos([good.id, randomUUID()]).map((p) => p.id), [good.id]);
  await w.exporter.idle();
  assert.deepEqual(w.library.exports(w.sessionId), []);
  assert.deepEqual(w.engine.calls, []);
  assert.equal(text(good.path), "lightroom IMG_3-Edit.psd");
}));

test("save back fails when Lightroom’s copy is gone", setup(async (w) => {
  const lightroom = join(w.dir, "Lightroom");
  const gone = lightroomPhoto(w, lightroom, "IMG_1-Edit.tif");
  const goneDuring = lightroomPhoto(w, lightroom, "IMG_2-Edit.tif");
  rmSync(gone.path);
  // Lightroom's copy disappears while the engine writes.
  w.engine.plan = [() => rmSync(goneDuring.path)];

  const batchId = w.exporter.saveBack([gone.id, goneDuring.id]);
  await w.exporter.idle();

  assert.deepEqual(rows(w, batchId).map((r) => [r.status, r.message, r.partPath]), [
    ["failed", LIGHTROOM_GONE, null], ["failed", LIGHTROOM_GONE, null],
  ]);
  assert.deepEqual(w.engine.calls.map((c) => c.args.source), [goneDuring.snapshotPath]);
  assert.deepEqual(readdirSync(lightroom), []);
  assert.equal(w.library.photo(goneDuring.id)!.savedBackSha256, null);
}));

test("save back refuses when Lightroom’s copy changed after it was sent here", setup(async (w) => {
  const lightroom = join(w.dir, "Lightroom");
  const before = lightroomPhoto(w, lightroom, "IMG_1-Edit.tif");
  const during = lightroomPhoto(w, lightroom, "IMG_2-Edit.tif");
  // Lightroom wrote its copy again after Edit In (new edits or XMP), before Save back, and while the engine writes.
  writeFileSync(before.path, "lightroom IMG_1-Edit.tif, edited again");
  w.engine.plan = ["ok", () => writeFileSync(during.path, "lightroom IMG_2-Edit.tif, edited again")];

  const batchId = w.exporter.saveBack([before.id, during.id]);
  await w.exporter.idle();

  assert.deepEqual(rows(w, batchId).map((r) => [r.status, r.message, r.partPath, r.targetPath]), [
    ["failed", LIGHTROOM_CHANGED, null, null], ["failed", LIGHTROOM_CHANGED, null, null],
  ]);
  assert.equal(w.engine.calls.length, 2);
  assert.equal(text(before.path), "lightroom IMG_1-Edit.tif, edited again");
  assert.equal(text(during.path), "lightroom IMG_2-Edit.tif, edited again");
  assert.deepEqual(readdirSync(lightroom).sort(), ["IMG_1-Edit.tif", "IMG_2-Edit.tif"]); // no part file is left
  assert.equal(w.library.photo(before.id)!.savedBackSha256, null);
  assert.equal(w.library.photo(during.id)!.savedBackSha256, null);
}));

test("a second save back replaces the copy the first one wrote", setup(async (w) => {
  const lightroom = join(w.dir, "Lightroom");
  const one = lightroomPhoto(w, lightroom, "IMG_1-Edit.tif");
  const first = w.exporter.saveBack([one.id]);
  await w.exporter.idle();
  assert.equal(rows(w, first)[0]!.status, "done");

  writeFileSync(one.snapshotPath!, "snapshot IMG_1-Edit.tif, retouched more");
  const second = w.exporter.saveBack([one.id]);
  await w.exporter.idle();

  assert.deepEqual(rows(w, second).map((r) => [r.status, r.message]), [["done", null]]);
  assert.equal(text(one.path), "out:snapshot IMG_1-Edit.tif, retouched more");
  assert.equal(w.library.photo(one.id)!.savedBackSha256, sha256(readFileSync(one.path)));
}));

test("after export opens up to 10 files in Photoshop, else shows the folder", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const ids = Array.from({ length: 11 }, (_, i) => photo(w, folder, `IMG_${i + 1}.jpg`).id);
  const run = async (photoIds: string[], change: Partial<TemplateBody>) => {
    w.after = [];
    w.notices = [];
    const batchId = w.exporter.exportPhotos(photoIds, template(CLIENT, { addNumber: true, ...change }), "local");
    await w.exporter.idle();
    return rows(w, batchId).flatMap((r) => (r.targetPath ? [r.targetPath] : []));
  };

  let files = await run(ids.slice(0, 2), { after: "photoshop", suffix: "_ps" });
  assert.equal(files.length, 2);
  assert.deepEqual(w.after, [["photoshop", files]]);
  assert.deepEqual(w.notices, []);

  files = await run(ids, { after: "photoshop", suffix: "_many" });
  assert.equal(files.length, 11);
  assert.deepEqual(w.after, [["folder", files]]);
  assert.deepEqual(w.notices, [["Export finished", [MORE_THAN_10]]]);

  w.photoshop = "missing";
  files = await run(ids.slice(0, 3), { after: "photoshop", suffix: "_noPs" });
  assert.deepEqual(w.after, [["photoshop", files], ["folder", files]]);
  assert.deepEqual(w.notices, [["Export finished", [NO_PHOTOSHOP]]]);

  w.photoshop = "done";
  files = await run(ids.slice(0, 2), { after: "folder", suffix: "_folder" });
  assert.deepEqual(w.after, [["folder", files]]);
  assert.deepEqual(w.notices, []);

  files = await run(ids.slice(0, 2), { after: "nothing", suffix: "_nothing" });
  assert.deepEqual(w.after, []);

  // Nothing after a batch with no done files.
  w.library.updatePhoto(ids[0]!, { status: "missing", message: MISSING });
  files = await run(ids.slice(0, 1), { after: "photoshop", suffix: "_none" });
  assert.deepEqual(files, []);
  assert.deepEqual(w.after, []);

  // A failing action is logged and the export stays done.
  w.photoshop = "throw";
  const batchId = w.exporter.exportPhotos([ids[1]!], template(CLIENT, { after: "photoshop", suffix: "_throw" }), "local");
  await w.exporter.idle();
  assert.equal(rows(w, batchId)[0]!.status, "done");
  assert.equal(w.logs.length, 1);
}));

const SKIN = parseRetouch({ v: 1, skinTone: { on: true, amount: 80 } });
const ALL_OFF = parseRetouch({ v: 1, heal: { on: false, amount: 100, sensitivity: 50, evenTone: 50 } });

/** Stores retouch settings on a photo the way the app does: under `settings.retouch`. */
const setRetouch = (w: World, id: string, retouch: unknown) =>
  w.library.updatePhoto(id, { settings: { ...w.library.photo(id)!.settings, retouch } });

test("an export queued with tools on stores and sends the settings; with all off sends no retouch", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const on = photo(w, folder, "IMG_1.jpg");
  const off = photo(w, folder, "IMG_2.jpg");
  const unset = photo(w, folder, "IMG_3.jpg");
  setRetouch(w, on.id, SKIN);
  setRetouch(w, off.id, ALL_OFF);

  const batchId = w.exporter.exportPhotos([on.id, off.id, unset.id], template(CLIENT), "local");
  await w.exporter.idle();

  const [a, b, c] = rows(w, batchId);
  assert.deepEqual(a!.retouch, SKIN);
  assert.equal(b!.retouch, null);
  assert.equal(c!.retouch, null);
  assert.deepEqual(w.engine.calls[0]!.args.retouch, { settings: SKIN, cacheDir: join(w.dir, "cache", on.id) });
  for (const call of w.engine.calls.slice(1)) {
    assert.equal(Object.hasOwn(call.args, "retouch"), false);
    assert.deepEqual(Object.keys(call.args).sort(), ["part", "source", "template"]);
  }
  assert.deepEqual(rows(w, batchId).map((r) => r.status), ["done", "done", "done"]);
}));

test("retouch settings changed after queueing do not reach the export; a retry uses the stored ones", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  setRetouch(w, one.id, SKIN);
  w.engine.plan = ["crash"];
  const batchId = w.exporter.exportPhotos([one.id], template(CLIENT), "local");
  await w.exporter.idle();
  const [failed] = rows(w, batchId);
  assert.equal(failed!.status, "failed");
  assert.deepEqual(failed!.retouch, SKIN);

  setRetouch(w, one.id, parseRetouch({ v: 1, volume: { on: true, amount: 10, framing: "full" } }));
  await w.exporter.retry(failed!.id);
  await w.exporter.idle();

  assert.equal(rows(w, batchId)[0]!.status, "done");
  assert.deepEqual(w.engine.calls[1]!.args.retouch, { settings: SKIN, cacheDir: join(w.dir, "cache", one.id) });

  // A photo that had no tools on when it was queued stays plain on retry, whatever it has now.
  const plain = photo(w, folder, "IMG_2.jpg");
  w.engine.plan = ["crash", "ok", "crash"];
  const second = w.exporter.exportPhotos([plain.id], template(CLIENT), "local");
  await w.exporter.idle();
  setRetouch(w, plain.id, SKIN);
  await w.exporter.retry(rows(w, second)[0]!.id);
  await w.exporter.idle();
  assert.equal(rows(w, second)[0]!.status, "done");
  assert.equal(Object.hasOwn(w.engine.calls[3]!.args, "retouch"), false);
}));

test("save back sends the settings too", setup(async (w) => {
  const lightroom = join(w.dir, "Lightroom");
  const one = lightroomPhoto(w, lightroom, "IMG_1-Edit.tif");
  const plain = lightroomPhoto(w, lightroom, "IMG_2-Edit.tif");
  setRetouch(w, one.id, SKIN);

  const batchId = w.exporter.saveBack([one.id, plain.id]);
  await w.exporter.idle();

  const [a, b] = rows(w, batchId);
  assert.deepEqual(a!.retouch, SKIN);
  assert.equal(b!.retouch, null);
  assert.deepEqual(w.engine.calls[0]!.args.retouch, { settings: SKIN, cacheDir: join(w.dir, "cache", one.id) });
  assert.equal(w.engine.calls[0]!.args.saveBack, true);
  assert.equal(Object.hasOwn(w.engine.calls[1]!.args, "retouch"), false);
}));

test("settings written by a newer app or a broken value are exported as no tools, and left untouched", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const newer = photo(w, folder, "IMG_1.jpg");
  const broken = photo(w, folder, "IMG_2.jpg");
  const newerValue = { v: 2, heal: { on: true, brand: "new" } };
  setRetouch(w, newer.id, newerValue);
  setRetouch(w, broken.id, { v: 1, skinTone: { on: true } });

  const batchId = w.exporter.exportPhotos([newer.id, broken.id], template(CLIENT), "local");
  await w.exporter.idle();

  assert.deepEqual(rows(w, batchId).map((r) => [r.status, r.retouch]), [["done", null], ["done", null]]);
  for (const call of w.engine.calls) assert.equal(Object.hasOwn(call.args, "retouch"), false);
  assert.deepEqual(w.library.photo(newer.id)!.settings.retouch, newerValue);
}));

const LAYERED = "ready-photoshop-layered"; // _Layered, PSD

test("places a PSB under its .psb name", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "photo.jpg", "big");
  w.engine.format = "psb";

  const batchId = w.exporter.exportPhotos([one.id], template(LAYERED), "local");
  await w.exporter.idle();

  const [row] = rows(w, batchId);
  assert.equal(row!.status, "done");
  assert.equal(row!.targetPath, join(folder, "photo_Layered.psb"));
  assert.equal(text(join(folder, "photo_Layered.psb")), "out:big");
  assert.deepEqual(readdirSync(folder).sort(), ["photo.jpg", "photo_Layered.psb"]);
  assert.deepEqual(w.logs, []);
}));

test("places a PSB under the next free .psb name", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "photo.jpg", "big");
  writeFileSync(join(folder, "photo_Layered.psb"), "taken");
  w.engine.format = "psb";

  const batchId = w.exporter.exportPhotos([one.id], template(LAYERED), "local");
  await w.exporter.idle();

  assert.equal(rows(w, batchId)[0]!.targetPath, join(folder, "photo_Layered-2.psb"));
  assert.equal(text(join(folder, "photo_Layered.psb")), "taken");
  assert.equal(text(join(folder, "photo_Layered-2.psb")), "out:big");
  assert.deepEqual(readdirSync(folder).sort(), ["photo.jpg", "photo_Layered-2.psb", "photo_Layered.psb"]);
}));

test("a PSB does not reserve the .psd name, and a taken .psd name does not matter", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const a = photo(w, folder, "photo.jpg", "a");
  writeFileSync(join(folder, "photo_Layered.psd"), "someone's psd");
  w.engine.format = "psb";
  const first = w.exporter.exportPhotos([a.id], template(LAYERED), "local");
  await w.exporter.idle();
  assert.equal(rows(w, first)[0]!.targetPath, join(folder, "photo_Layered.psb"));

  // The next export is a PSD again: its .psd name is taken by the file above, so it gets -2.
  w.engine.format = "psd";
  const second = w.exporter.exportPhotos([a.id], template(LAYERED), "local");
  await w.exporter.idle();
  assert.equal(rows(w, second)[0]!.targetPath, join(folder, "photo_Layered-2.psd"));
}));

test("a PSD result keeps .psd", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "photo.jpg", "small");
  w.engine.format = "psd";

  const batchId = w.exporter.exportPhotos([one.id], template(LAYERED), "local");
  await w.exporter.idle();

  assert.equal(rows(w, batchId)[0]!.targetPath, join(folder, "photo_Layered.psd"));
  assert.deepEqual(readdirSync(folder).sort(), ["photo.jpg", "photo_Layered.psd"]);
}));

test("the free space check of a layered export counts the tools that are on", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "photo.jpg", "x"); // 40 × 30: flat PSD 73,456 bytes, layered with two tools 97,216
  setRetouch(w, one.id, parseRetouch({ v: 1, skinTone: { on: true, amount: 80 }, dodgeBurn: { on: true, amount: 50 } }));

  const layered = w.exporter.exportPhotos([one.id], template(LAYERED), "local");
  await w.exporter.idle();
  const [refused] = rows(w, layered);
  assert.equal(refused!.status, "failed");
  assert.equal(refused!.message, "There isn’t enough free space in “photos”.");
  assert.deepEqual(w.engine.calls, []);

  const flat = w.exporter.exportPhotos([one.id], template(LAYERED, { layers: "flat" }), "local");
  await w.exporter.idle();
  assert.equal(rows(w, flat)[0]!.status, "done");
}, { free: 80_000 }));

test("the free space check counts the eye tools", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "photo.jpg", "x"); // 40 × 30 layered PSD: two tools 97,216 bytes, seven 136,816; free space 130,000 lies above six tools (128,896), so an eye tool left uncounted would let the export through
  setRetouch(w, one.id, parseRetouch({ v: 1, skinTone: { on: true, amount: 80 }, dodgeBurn: { on: true, amount: 50 } }));
  const two = w.exporter.exportPhotos([one.id], template(LAYERED), "local");
  await w.exporter.idle();
  assert.equal(rows(w, two)[0]!.status, "done");

  const d = parseRetouch({ v: 2 });
  setRetouch(w, one.id, parseRetouch({
    v: 2,
    heal: { ...d.heal, on: true, amount: 100 },
    skinTone: { on: true, amount: 100 },
    dodgeBurn: { on: true, amount: 100 },
    volume: { ...d.volume, on: true, amount: 100 },
    fabric: { ...d.fabric, on: true, amount: 100, marks: [[0.5, 0.5, 0.01]] },
    eyeVessels: { on: true, amount: 100 },
    eyeBrilliance: { on: true, amount: 100 },
  }));
  const seven = w.exporter.exportPhotos([one.id], template(LAYERED), "local");
  await w.exporter.idle();
  const [refused] = rows(w, seven);
  assert.equal(refused!.status, "failed");
  assert.equal(refused!.message, "There isn’t enough free space in “photos”.");
  assert.equal(w.engine.calls.length, 1);
}, { free: 130_000 }));

test("a RAW export reads the working copy when the frozen key matches", setup(async (w) => {
  const raw = rawPhoto(w, join(w.dir, "shoot"), "IMG_1.CR3", RECIPE_B);
  const batchId = w.exporter.exportPhotos([raw.id], template(CLIENT), "local");
  await w.exporter.idle();
  const [row] = rows(w, batchId);
  assert.equal(row!.status, "done");
  assert.deepEqual(row!.raw, { recipe: RECIPE_B, recipeKey: keyOf(RECIPE_B) });
  assert.deepEqual(w.engine.calls.map((c) => c.cmd), ["export"]);
  // The export reads its own link to the working copy, in a folder of its own that is gone afterwards.
  const source = w.engine.calls[0]!.args.source;
  assert.equal(basename(source), "developed.tif");
  assert.equal(dirname(dirname(source)), join(w.dir, "cache", raw.id));
  assert.match(basename(dirname(source)), EXPORT_FOLDER);
  assert.equal(existsSync(dirname(source)), false);
  assert.deepEqual(readdirSync(join(w.dir, "cache", raw.id)).sort(), ["developed.json", "developed.tif"]);
  assert.equal(text(row!.targetPath!), `out:tif:${JSON.stringify(RECIPE_B)}`);
  assert.deepEqual(w.rawUsed, [raw.id]);
  assert.equal(text(raw.path), "raw IMG_1.CR3");
  assert.deepEqual(w.logs, []);
}));

test("a RAW export whose frozen key differs develops into export-<uuid> and removes it", setup(async (w) => {
  const folder = join(w.dir, "shoot");
  const first = photo(w, folder, "a.jpg", "a");
  const raw = rawPhoto(w, folder, "IMG_1.CR3", RECIPE_A);
  const own = join(w.dir, "cache", raw.id);
  let used = "";
  // The recipe becomes B while the first photo is exported, and the working copy is developed again for B.
  w.engine.plan = [() => {
    setRecipe(w, raw.id, RECIPE_B);
    writeWorkingCopy(w, raw.id, RECIPE_B);
  }, "ok", (call) => {
    used = call.args.source;
    assert.ok(existsSync(used));
  }];
  const batchId = w.exporter.exportPhotos([first.id, raw.id], template(CLIENT), "local");
  await w.exporter.idle();
  const done = rows(w, batchId);
  assert.deepEqual(done.map((r) => r.status), ["done", "done"]);
  assert.deepEqual(done[1]!.raw, { recipe: RECIPE_A, recipeKey: keyOf(RECIPE_A) });
  assert.deepEqual(w.engine.calls.map((c) => c.cmd), ["export", "develop", "export"]);
  const develop = w.engine.calls[1]!;
  assert.equal(develop.args.path, raw.path);
  assert.deepEqual(develop.args.recipe, RECIPE_A);
  assert.equal(dirname(develop.args.cacheDir!), own);
  assert.match(basename(develop.args.cacheDir!), EXPORT_FOLDER);
  assert.equal(develop.options.priority, "background");
  assert.ok(develop.options.signal);
  assert.equal(used, join(develop.args.cacheDir!, "developed.tif"));
  assert.equal(text(done[1]!.targetPath!), `out:tif:${JSON.stringify(RECIPE_A)}`);
  assert.equal(existsSync(develop.args.cacheDir!), false);
  assert.deepEqual(readdirSync(own).sort(), ["developed.json", "developed.tif"]);
  assert.equal(text(join(own, "developed.tif")), `tif:${JSON.stringify(RECIPE_B)}`);
  assert.deepEqual(w.rawUsed, []);
  assert.equal(text(raw.path), "raw IMG_1.CR3");
  assert.deepEqual(w.logs, []);
}));

test("a develop refusal fails the item with its message", setup(async (w) => {
  const raw = rawPhoto(w, join(w.dir, "shoot"), "IMG_1.CR3", RECIPE_A, RECIPE_B);
  const own = join(w.dir, "cache", raw.id);
  w.engine.failDevelop = new RetouchError("raw_corrupt", "This RAW file is damaged.");
  const batchId = w.exporter.exportPhotos([raw.id], template(CLIENT), "local");
  await w.exporter.idle();
  const [row] = rows(w, batchId);
  assert.equal(row!.status, "failed");
  assert.equal(row!.message, "This RAW file is damaged.");
  assert.deepEqual(w.engine.calls.map((c) => c.cmd), ["develop"]);
  assert.match(basename(w.engine.calls[0]!.args.cacheDir!), EXPORT_FOLDER);
  assert.deepEqual(readdirSync(own).sort(), ["developed.json", "developed.tif"]);
  assert.deepEqual(parts(join(w.dir, "shoot")), []);
  assert.deepEqual(w.rawUsed, []);
}));

test("an export queued while a new recipe develops freezes no key and develops privately", setup(async (w) => {
  const raw = rawPhoto(w, join(w.dir, "shoot"), "IMG_1.CR3", RECIPE_A);
  const own = join(w.dir, "cache", raw.id);
  // As `setRecipe` leaves it: recipe B stored, A's key kept, while B develops.
  w.library.setRaw(raw.id, {
    ...NOTHING_REPORTED, recipe: RECIPE_B, recipeKey: keyOf(RECIPE_A), camera: { make: "Canon", model: "Canon EOS R6" }, profiles: [], state: "developing", message: null,
  });
  const batchId = w.exporter.exportPhotos([raw.id], template(CLIENT), "local");
  await w.exporter.idle();
  const [row] = rows(w, batchId);
  assert.equal(row!.status, "done");
  assert.deepEqual(row!.raw, { recipe: RECIPE_B, recipeKey: null });
  assert.deepEqual(w.engine.calls.map((c) => c.cmd), ["develop", "export"]);
  assert.deepEqual(w.engine.calls[0]!.args.recipe, RECIPE_B);
  assert.match(basename(w.engine.calls[0]!.args.cacheDir!), EXPORT_FOLDER);
  assert.equal(text(row!.targetPath!), `out:tif:${JSON.stringify(RECIPE_B)}`);
  assert.equal(text(join(own, "developed.tif")), `tif:${JSON.stringify(RECIPE_A)}`);
  assert.deepEqual(readdirSync(own).sort(), ["developed.json", "developed.tif"]);
  assert.deepEqual(w.rawUsed, []);
}));

/** Two recipes whose working copies have the same length, as all version 2 copies of one photo have. */
const [SAME_A, SAME_B] = [0.5, 0.7].map((exposure): RawRecipe => ({ ...DEFAULT_RECIPE, light: { ...DEFAULT_RECIPE.light, exposure } })) as [RawRecipe, RawRecipe];

/** A photo with recipe A and A's working copy, whose record has the TIFF's modified time as the engine writes it. */
function timedPhoto(w: World) {
  const raw = rawPhoto(w, join(w.dir, "shoot"), "IMG_1.CR3", SAME_A);
  const own = join(w.dir, "cache", raw.id);
  const [tif, state] = [join(own, "developed.tif"), join(own, "developed.json")];
  const record = (change: object) => writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, "utf8")), ...change }));
  const time = () => statSync(tif, { bigint: true }).mtimeNs.toString();
  record({ mtime: time() });
  return {
    raw, tif, record, time,
    /** Another file with B's picture, of the same length and five seconds younger, takes the TIFF's place; the record stays. */
    putB: () => {
      const old = statSync(tif);
      const part = join(own, "b.part");
      writeFileSync(part, `tif:${JSON.stringify(SAME_B)}`);
      utimesSync(part, old.atime, new Date(old.mtimeMs + 5000));
      renameSync(part, tif);
      assert.equal(statSync(tif).size, old.size);
    },
    /** Exports the photo as it is now: what the engine was asked, and the picture in the file. */
    run: async () => {
      const from = w.engine.calls.length;
      const batchId = w.exporter.exportPhotos([raw.id], template(CLIENT), "local");
      await w.exporter.idle();
      const [row] = rows(w, batchId);
      assert.equal(row!.status, "done", row!.message ?? "");
      return [w.engine.calls.slice(from).map((call) => call.cmd), text(row!.targetPath!)];
    },
  };
}
const FROM_COPY = [["export"], `out:tif:${JSON.stringify(SAME_A)}`];
const FROM_RAW = [["develop", "export"], `out:tif:${JSON.stringify(SAME_A)}`];
/** Runs `act` with these functions of fs in place of its own. */
async function withFs(change: Partial<Pick<typeof fs, "link" | "copyFile">>, act: () => Promise<void>): Promise<void> {
  const spies = Object.entries(change).map(([name, run]) => mock.method(fs, name as "link", run as typeof fs.link));
  syncBuiltinESMExports();
  try {
    await act();
  } finally {
    for (const spy of spies) spy.mock.restore();
    syncBuiltinESMExports();
  }
}
const noLink = async () => { throw Object.assign(new Error("no hard links here"), { code: "EPERM" }); };

test("a working copy whose record has a modified time is exported only when the time is the TIFF's", setup(async (w) => {
  const { tif, record, time, putB, run } = timedPhoto(w);
  assert.deepEqual(await run(), FROM_COPY);
  record({ mtime: Number(time()) }); // no text: it can't be exact
  assert.deepEqual(await run(), FROM_RAW);
  record({ mtime: time() });
  putB();
  assert.deepEqual(await run(), FROM_RAW);
  record({ mtime: undefined }); // a record of an older build: the key and the length are all there is
  writeFileSync(tif, `tif:${JSON.stringify(SAME_A)}`);
  assert.deepEqual(await run(), FROM_COPY);
  assert.deepEqual(w.logs, []);
}));

test("a working copy replaced by one of the same length around the export's link is not exported as the old one", setup(async (w) => {
  const { link } = fs;
  for (const when of ["before the link, the record still there", "after the link, with its own record"]) {
    const { putB, record, time, run } = timedPhoto(w);
    let links = 0;
    await withFs({
      link: async (from, to) => {
        if (basename(String(from)) !== "developed.tif") return link(from, to); // the exported file gets its name
        links += 1;
        if (when.startsWith("before")) putB();
        await link(from, to);
        if (when.startsWith("before")) return;
        putB();
        record({ recipeKey: keyOf(SAME_B), mtime: time() });
      },
    }, async () => { assert.deepEqual(await run(), FROM_RAW, when); });
    assert.equal(links, 1, when);
  }
  assert.deepEqual(w.logs, []);
}));

test("where no hard link can be made the copy need not keep the time, but the working copy must still be the recorded one after it", setup(async (w) => {
  const { copyFile, link } = fs;
  const { tif, run } = timedPhoto(w);
  const source = (path: unknown) => basename(String(path)) === "developed.tif";
  let copied = "";
  const linkOthers: typeof fs.link = (from, to) => (source(from) ? noLink() : link(from, to));
  await withFs({ link: linkOthers, copyFile: async (from, to) => {
    await copyFile(from, to);
    copied = String(to);
    utimesSync(copied, new Date(0), new Date(0)); // a drive that keeps no time
  } }, async () => { assert.deepEqual(await run(), FROM_COPY); });
  assert.equal(basename(copied), "developed.tif");
  assert.notEqual(copied, tif);
  for (const when of ["before", "after"]) { // the copy: of B, or of A while B took its place
    const now = timedPhoto(w);
    await withFs({ link: linkOthers, copyFile: async (from, to) => {
      if (when === "before") now.putB();
      await copyFile(from, to);
      if (when === "after") now.putB();
    } }, async () => { assert.deepEqual(await now.run(), FROM_RAW, when); });
  }
}));

const RECIPE_OLD: RawRecipe = { v: 1, profile: "neutral", wb: { mode: "asShot", warmth: 20, tint: 0 }, exposure: 0.5 };
const RECIPE_FULL: RawRecipe = {
  v: 2, profile: "neutral", wb: { mode: "custom", temp: 5122, tint: -3 }, light: { exposure: 0.35, contrast: 10, highlights: -40, shadows: 25, whites: 5, blacks: -5 },
};
for (const [name, recipe] of [["version 1", RECIPE_OLD], ["version 2", RECIPE_FULL]] as const) {
  test(`an export freezes a ${name} recipe whole and develops exactly it, without keep, when the photo has moved on`, setup(async (w) => {
    // The working copy is of another recipe, so the item develops its own copy from the frozen one.
    const raw = rawPhoto(w, join(w.dir, "shoot"), "IMG_1.CR3", recipe, RECIPE_A);
    const batchId = w.exporter.exportPhotos([raw.id], template(CLIENT), "local");
    setRecipe(w, raw.id, RECIPE_B);
    await w.exporter.idle();
    const [row] = rows(w, batchId);
    assert.equal(row!.status, "done");
    assert.deepEqual(row!.raw, { recipe, recipeKey: keyOf(recipe) });
    assert.deepEqual(w.engine.calls.map((c) => c.cmd), ["develop", "export"]);
    assert.deepEqual(w.engine.calls[0]!.args.recipe, recipe);
    assert.equal("keep" in w.engine.calls[0]!.args, false); // an export engine keeps no photo in memory
    assert.equal(text(row!.targetPath!), `out:tif:${JSON.stringify(recipe)}`);
  }));
}

test("a photo whose stored recipe this version can't read is not exported; after Reset all, Retry exports it", setup(async (w) => {
  const folder = join(w.dir, "shoot");
  const raw = rawPhoto(w, folder, "IMG_1.CR3", RECIPE_A);
  const other = photo(w, folder, "a.jpg", "a");
  const newer = { recipe: { v: 3, look: "x" }, recipeKey: "0123456789abcdef", camera: { make: "", model: "" }, profiles: [], state: "ready", message: null };
  w.library.updatePhoto(raw.id, { settings: { raw: newer } });
  const batchId = w.exporter.exportPhotos([raw.id, other.id], template(CLIENT), "local");
  await w.exporter.idle();
  const [refused, fine] = rows(w, batchId);
  assert.deepEqual([refused!.status, refused!.message, refused!.raw], ["failed", RAW_WORDS.newer, null]);
  assert.equal(fine!.status, "done"); // the rest of the batch goes on
  assert.deepEqual(w.engine.calls.map((c) => c.cmd), ["export"]);
  assert.deepEqual(w.library.photo(raw.id)!.settings.raw, newer);
  setRecipe(w, raw.id, RECIPE_A);
  await w.exporter.retry(refused!.id);
  await w.exporter.idle();
  assert.equal(rows(w, batchId)[0]!.status, "done");
}));

test("a develop that answers with another recipe fails the item, and says so in the log", setup(async (w) => {
  const raw = rawPhoto(w, join(w.dir, "shoot"), "IMG_1.CR3", RECIPE_OLD, RECIPE_A);
  w.engine.answerRecipe = RECIPE_B;
  const batchId = w.exporter.exportPhotos([raw.id], template(CLIENT), "local");
  await w.exporter.idle();
  const [row] = rows(w, batchId);
  assert.deepEqual([row!.status, row!.message], ["failed", "Something went wrong. Please try again."]);
  assert.deepEqual(w.engine.calls.map((c) => c.cmd), ["develop"]);
  assert.equal(w.logs.length, 1);
}));

// An engine writes the recipe back as its own JSON, so the order of the fields is not the app's.
for (const [name, recipe, echo] of [
  ["version 1", RECIPE_OLD, '{"exposure": 0.5, "profile": "neutral", "v": 1, "wb": {"mode": "asShot", "tint": 0, "warmth": 20}}'],
  ["version 2", RECIPE_FULL, '{"light": {"blacks": -5, "contrast": 10, "exposure": 0.35, "highlights": -40, "shadows": 25, "whites": 5}, '
    + '"profile": "neutral", "v": 2, "wb": {"mode": "custom", "temp": 5122, "tint": -3}}'],
] as const) {
  test(`a develop that writes a ${name} recipe back with its fields in another order is taken as the same`, setup(async (w) => {
    const raw = rawPhoto(w, join(w.dir, "shoot"), "IMG_1.CR3", recipe, RECIPE_B);
    w.engine.answerRecipe = JSON.parse(echo) as RawRecipe;
    const batchId = w.exporter.exportPhotos([raw.id], template(CLIENT), "local");
    await w.exporter.idle();
    assert.equal(rows(w, batchId)[0]!.status, "done");
    assert.deepEqual(w.engine.calls.map((c) => c.cmd), ["develop", "export"]);
    assert.deepEqual(w.logs, []);
  }));
}

test("an export uses its own link to the working copy, so a re-develop meanwhile cannot change it", setup(async (w) => {
  const raw = rawPhoto(w, join(w.dir, "shoot"), "IMG_1.CR3", RECIPE_A);
  const own = join(w.dir, "cache", raw.id);
  let source = "";
  // Between the check and the export a develop of recipe B replaces the working copy, as the engine does: a part file, then a rename.
  w.engine.plan = [(call) => {
    source = call.args.source;
    const part = join(own, "developed.tif.part");
    writeFileSync(part, `tif:${JSON.stringify(RECIPE_B)}`);
    renameSync(part, join(own, "developed.tif"));
  }];
  const batchId = w.exporter.exportPhotos([raw.id], template(CLIENT), "local");
  await w.exporter.idle();
  const [row] = rows(w, batchId);
  assert.equal(row!.status, "done");
  assert.match(basename(dirname(source)), EXPORT_FOLDER);
  assert.equal(text(row!.targetPath!), `out:tif:${JSON.stringify(RECIPE_A)}`);
  assert.equal(text(join(own, "developed.tif")), `tif:${JSON.stringify(RECIPE_B)}`);
  assert.equal(existsSync(dirname(source)), false);
  assert.deepEqual(w.rawUsed, [raw.id]);
  assert.deepEqual(w.logs, []);
}));

// ---------------------------------------------------------------- licence

const HEAL = parseRetouch({ v: 1, heal: { on: true, amount: 100, sensitivity: 50, evenTone: 50 } });
const NEEDS_SIGN_IN = "Sign in once online to use the retouch tools and export.";
const CREDITS_USED = "Your offline credits are used up. Connect to the internet to continue.";
const GENERIC = "Something went wrong. Please try again.";

test("a retouched export asks for a retouch licence before the engine, and spends after it", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "portrait.jpg");
  setRetouch(w, one.id, HEAL);
  let enginesAtCheck = -1;
  const ensure = w.gate.ensureForExport.bind(w.gate);
  w.gate.ensureForExport = async (kind, photoKey, running) => {
    enginesAtCheck = w.engine.calls.length;
    await ensure(kind, photoKey, running);
  };
  const batchId = w.exporter.exportPhotos([one.id], template(WEB), "local");
  await w.exporter.idle();
  const [row] = rows(w, batchId);
  assert.equal(row!.status, "done");
  assert.equal(enginesAtCheck, 0);
  assert.deepEqual(w.gate.calls.map((c) => c.what), ["ensure:retouch", "spend"]);
  assert.deepEqual(w.gate.calls.map((c) => c.photoKey), [one.sha256, one.sha256]);
  assert.equal(w.engine.calls.filter((c) => c.cmd === "export").length, 1);
  assert.deepEqual(Object.keys(w.gate.spends[0]!).sort(), ["exportId", "holdKey", "photoKey", "settingsKey", "spentAt", "tools"]);
  assert.match(w.gate.spends[0]!.holdKey, /^[0-9a-f]{64}$/);
  assert.match(w.gate.spends[0]!.settingsKey, /^[0-9a-f]{64}$/);
  assert.deepEqual(w.gate.spends[0]!.tools, ["heal"]);
  assert.equal(w.gate.spends[0]!.photoKey, one.sha256);
  assert.equal(w.gate.spends[0]!.exportId, row!.id);
  assert.ok(!Number.isNaN(Date.parse(w.gate.spends[0]!.spentAt)));
}));

test("a develop-only export asks for develop and spends nothing; Save back does the same checks", setup(async (w) => {
  const plain = photo(w, join(w.dir, "photos"), "plain.jpg");
  const off = photo(w, join(w.dir, "photos"), "off.jpg");
  setRetouch(w, off.id, ALL_OFF);
  const first = w.exporter.exportPhotos([plain.id, off.id], template(CLIENT), "local");
  await w.exporter.idle();
  assert.deepEqual(rows(w, first).map((r) => r.status), ["done", "done"]);
  assert.deepEqual(w.gate.calls, [{ what: "ensure:develop", photoKey: plain.sha256 }, { what: "ensure:develop", photoKey: off.sha256 }]);
  assert.equal(w.gate.spends.length, 0);

  w.gate.calls = [];
  const lightroom = join(w.dir, "Lightroom");
  const healed = lightroomPhoto(w, lightroom, "IMG_1-Edit.tif");
  const flat = lightroomPhoto(w, lightroom, "IMG_2-Edit.tif");
  setRetouch(w, healed.id, HEAL);
  const second = w.exporter.saveBack([healed.id, flat.id]);
  await w.exporter.idle();
  const [a, b] = rows(w, second);
  assert.deepEqual([a!.status, b!.status], ["done", "done"]);
  assert.deepEqual(w.gate.calls, [
    { what: "ensure:retouch", photoKey: healed.sha256 }, { what: "spend", photoKey: healed.sha256 }, { what: "ensure:develop", photoKey: flat.sha256 },
  ]);
  assert.equal(w.gate.spends.length, 1);
  assert.equal(w.gate.spends[0]!.exportId, a!.id);
  assert.deepEqual(w.gate.spends[0]!.tools, ["heal"]);
}));

test("a refused licence fails the row with its words and never calls the engine", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "portrait.jpg");
  setRetouch(w, one.id, HEAL);
  w.gate.refuse = new RetouchError("licence_required", NEEDS_SIGN_IN);
  const batchId = w.exporter.exportPhotos([one.id], template(WEB), "local");
  await w.exporter.idle();
  const [row] = rows(w, batchId);
  assert.equal(row!.status, "failed");
  assert.equal(row!.message, NEEDS_SIGN_IN);
  assert.equal(row!.partPath, null);
  assert.equal(w.engine.calls.filter((c) => c.cmd === "export").length, 0);
  assert.deepEqual(readdirSync(folder), ["portrait.jpg"]);
  assert.deepEqual(w.gate.calls.map((c) => c.what), ["ensure:retouch"]);

  // Save back is refused the same way, and Lightroom's copy is left as it was.
  const lr = lightroomPhoto(w, join(w.dir, "Lightroom"), "IMG_1-Edit.tif");
  const back = w.exporter.saveBack([lr.id]);
  await w.exporter.idle();
  assert.deepEqual([rows(w, back)[0]!.status, rows(w, back)[0]!.message], ["failed", NEEDS_SIGN_IN]);
  assert.deepEqual(readdirSync(join(w.dir, "Lightroom")), ["IMG_1-Edit.tif"]);
  assert.equal(text(lr.path), "lightroom IMG_1-Edit.tif");
  assert.equal(w.engine.calls.length, 0);
}));

test("a retouched photo with no fingerprint fails with the general words and never reaches the licence", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "portrait.jpg", "portrait", { sha256: null });
  setRetouch(w, one.id, HEAL);
  const batchId = w.exporter.exportPhotos([one.id], template(WEB), "local");
  await w.exporter.idle();
  const [row] = rows(w, batchId);
  assert.deepEqual([row!.status, row!.message], ["failed", GENERIC]);
  assert.deepEqual(w.gate.calls, []);
  assert.equal(w.engine.calls.length, 0);
  assert.deepEqual(readdirSync(folder), ["portrait.jpg"]);
  // Without tools on, the same photo exports as a develop, with an empty key.
  setRetouch(w, one.id, ALL_OFF);
  const again = w.exporter.exportPhotos([one.id], template(WEB), "local");
  await w.exporter.idle();
  assert.equal(rows(w, again)[0]!.status, "done");
  assert.deepEqual(w.gate.calls, [{ what: "ensure:develop", photoKey: "" }]);
}));

test("the spend is stored before the file gets its name", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "portrait.jpg");
  setRetouch(w, one.id, HEAL);
  let checked = false;
  w.gate.onSpend = () => {
    assert.equal(existsSync(join(folder, "portrait_Web.jpg")), false);
    assert.equal(parts(folder).length, 1); // the engine's file is written, still under its part name
    checked = true;
  };
  const batchId = w.exporter.exportPhotos([one.id], template(WEB), "local");
  await w.exporter.idle();
  assert.equal(checked, true);
  assert.equal(rows(w, batchId)[0]!.status, "done");
  assert.equal(existsSync(join(folder, "portrait_Web.jpg")), true);

  // Save back too: Lightroom's copy is still the one sent here when the spend is stored.
  const lr = lightroomPhoto(w, join(w.dir, "Lightroom"), "IMG_1-Edit.tif");
  setRetouch(w, lr.id, HEAL);
  checked = false;
  w.gate.onSpend = () => {
    assert.equal(text(lr.path), "lightroom IMG_1-Edit.tif");
    checked = true;
  };
  const back = w.exporter.saveBack([lr.id]);
  await w.exporter.idle();
  assert.equal(checked, true);
  assert.equal(rows(w, back)[0]!.status, "done");
  assert.equal(text(lr.path), "out:snapshot IMG_1-Edit.tif");
}));

test("a retouched Save back refused because Lightroom's copy is gone or changed spends nothing", setup(async (w) => {
  const lightroom = join(w.dir, "Lightroom");
  const gone = lightroomPhoto(w, lightroom, "IMG_1-Edit.tif");
  const changed = lightroomPhoto(w, lightroom, "IMG_2-Edit.tif");
  setRetouch(w, gone.id, HEAL);
  setRetouch(w, changed.id, HEAL);
  // While the engine works, Lightroom deletes one copy and edits the other.
  w.engine.plan = [() => rmSync(gone.path), () => writeFileSync(changed.path, "edited in Lightroom")];
  const batchId = w.exporter.saveBack([gone.id, changed.id]);
  await w.exporter.idle();
  const [a, b] = rows(w, batchId);
  assert.deepEqual([a!.status, a!.message, a!.partPath], ["failed", LIGHTROOM_GONE, null]);
  assert.deepEqual([b!.status, b!.message, b!.partPath], ["failed", LIGHTROOM_CHANGED, null]);
  assert.deepEqual(w.gate.calls.map((c) => c.what), ["ensure:retouch", "ensure:retouch"]);
  assert.equal(w.gate.spends.length, 0);
  assert.deepEqual(readdirSync(lightroom), ["IMG_2-Edit.tif"]);
  assert.equal(text(changed.path), "edited in Lightroom");
  assert.equal(w.gate.finished, 0);
}));

test("a spend that cannot be stored fails the row and leaves no file", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "portrait.jpg");
  setRetouch(w, one.id, HEAL);
  w.gate.spendError = new Error("EIO");
  const batchId = w.exporter.exportPhotos([one.id], template(WEB), "local");
  await w.exporter.idle();
  const [row] = rows(w, batchId);
  assert.deepEqual([row!.status, row!.message, row!.partPath, row!.targetPath], ["failed", GENERIC, null, null]);
  assert.deepEqual(readdirSync(folder), ["portrait.jpg"]);
  assert.equal(w.engine.calls.length, 1);

  const lr = lightroomPhoto(w, join(w.dir, "Lightroom"), "IMG_1-Edit.tif");
  setRetouch(w, lr.id, HEAL);
  const back = w.exporter.saveBack([lr.id]);
  await w.exporter.idle();
  assert.deepEqual([rows(w, back)[0]!.status, rows(w, back)[0]!.message], ["failed", GENERIC]);
  assert.deepEqual(readdirSync(join(w.dir, "Lightroom")), ["IMG_1-Edit.tif"]);
  assert.equal(text(lr.path), "lightroom IMG_1-Edit.tif");
  assert.equal(w.library.photo(lr.id)!.savedBackSha256, null);
  assert.equal(w.gate.finished, 0);
}));

test("batchFinished once per batch that made a file", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const ids = ["a.jpg", "b.jpg", "c.jpg"].map((name) => photo(w, folder, name).id);
  w.exporter.exportPhotos(ids, template(CLIENT), "local");
  await w.exporter.idle();
  assert.equal(w.gate.finished, 1);

  // A batch where nothing was made: no call.
  w.engine.plan = ["ok", "ok", "ok", "crash"]; // the fourth engine call crashes
  const failed = w.exporter.exportPhotos([ids[0]!], template(CLIENT, { suffix: "_x" }), "local");
  await w.exporter.idle();
  assert.equal(rows(w, failed)[0]!.status, "failed");
  assert.equal(w.gate.finished, 1);

  // Its retry makes a file: one call. Two batches queued together: one each.
  await w.exporter.retryBatch(failed);
  await w.exporter.idle();
  assert.equal(w.gate.finished, 2);
  w.exporter.exportPhotos([ids[1]!], template(CLIENT, { suffix: "_y" }), "local");
  w.exporter.exportPhotos([ids[2]!], template(CLIENT, { suffix: "_z" }), "local");
  await w.exporter.idle();
  assert.equal(w.gate.finished, 4);
}));

test("licenceItems: retouch for a photo with a tool on, develop otherwise", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const on = photo(w, folder, "on.jpg");
  const off = photo(w, folder, "off.jpg");
  const unset = photo(w, folder, "unset.jpg");
  const newer = photo(w, folder, "newer.jpg");
  const bare = photo(w, folder, "bare.jpg", "bare", { sha256: null });
  setRetouch(w, on.id, HEAL);
  setRetouch(w, off.id, ALL_OFF);
  setRetouch(w, newer.id, { v: 2, heal: { on: true, brand: "new" } });
  setRetouch(w, bare.id, SKIN);
  assert.deepEqual(w.exporter.licenceItems([on.id, off.id, "gone", unset.id, newer.id, bare.id]), [
    { kind: "retouch", photoKey: on.sha256 },
    { kind: "develop", photoKey: off.sha256 },
    { kind: "develop", photoKey: unset.sha256 },
    { kind: "develop", photoKey: newer.sha256 },
    { kind: "retouch", photoKey: "" },
  ]);
  assert.deepEqual(w.exporter.licenceItems([]), []);
}));

type LicenceWorld = { licence: Licence; server: FakeLicenceServer; offline: boolean; t: number };

/** A signed-in `Licence` on the Task 6 fake server, with a fixed clock; `offline` makes every call fail as offline. */
async function licenceWorld(dir: string, budget: number): Promise<LicenceWorld> {
  const box = fakeBox();
  const lw = { offline: false, t: Date.now() } as LicenceWorld;
  lw.server = new FakeLicenceServer({ clock: () => lw.t });
  const server: ServerLike = {
    request: (method, path, o) =>
      lw.offline ? Promise.reject(new ServerError("offline", "The server can’t be reached.", 0)) : lw.server.request(method, path, o),
  };
  lw.licence = new Licence({
    store: new LicenceStore(dir, box),
    box,
    deviceKey: { load: () => DeviceKey.load(dir, box), create: () => DeviceKey.create(dir, box) },
    server,
    keys: lw.server.keys,
    signIn: async (devicePublicKey) => {
      lw.server.devicePublicKey = devicePublicKey;
      return { sessionKey: "session-test", email: "a@b.test", computerId: lw.server.computerId, computerName: "StudioPC" };
    },
    onChange: () => {},
    now: () => lw.t,
    wait: async () => {},
  });
  await lw.licence.load();
  lw.server.budget = budget;
  await lw.licence.signIn();
  return lw;
}

/** `setup` with a real `Licence` as the exporter's gate; waits for its last sync before its folder is removed. */
function licensed(budget: number, run: (w: World, lw: LicenceWorld) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ur-exporter-licence-"));
    try {
      const lw = await licenceWorld(dir, budget);
      await setup((w) => run(w, lw), { licence: lw.licence })();
      await lw.licence.sync().catch(() => {});
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  };
}

const renews = (lw: LicenceWorld) => lw.server.calls.filter((c) => c.path === "app/licence/renew/");

test("with a real Licence: one credit per retouched photo, a re-export is free, an empty budget offline fails the row", licensed(1, async (w, lw) => {
  lw.offline = true;
  const folder = join(w.dir, "photos");
  const a = photo(w, folder, "A.jpg");
  const b = photo(w, folder, "B.jpg");
  setRetouch(w, a.id, HEAL);
  setRetouch(w, b.id, HEAL);
  const exportOne = async (id: string): Promise<ExportRow> => {
    const batchId = w.exporter.exportPhotos([id], template(CLIENT), "local");
    await w.exporter.idle();
    return rows(w, batchId)[0]!;
  };

  assert.equal((await exportOne(a.id)).status, "done");
  assert.equal(lw.licence.state().pending, 1);
  assert.deepEqual(lw.licence.state().offlineCredits, { left: 0, total: 1 });

  assert.equal((await exportOne(a.id)).status, "done");
  assert.equal(lw.licence.state().pending, 1);

  const refused = await exportOne(b.id);
  assert.deepEqual([refused.status, refused.message, refused.partPath], ["failed", CREDITS_USED, null]);
  assert.equal(lw.licence.state().pending, 1);
  assert.equal(parts(folder).length, 0);

  setRetouch(w, b.id, ALL_OFF);
  assert.equal((await exportOne(b.id)).status, "done");
  assert.equal(lw.licence.state().pending, 1);
  assert.deepEqual(readdirSync(folder).sort(), ["A.jpg", "A_Final-2.jpg", "A_Final.jpg", "B.jpg", "B_Final.jpg"]);
  assert.equal(w.engine.calls.length, 3);
}));

test("with a real Licence offline: two exports at once never spend more credits than are left", licensed(1, async (w, lw) => {
  lw.offline = true;
  w.exporter.setWorkers(2);
  const folder = join(w.dir, "photos");
  const [a, b] = ["A.jpg", "B.jpg"].map((name) => photo(w, folder, name));
  for (const one of [a!, b!]) setRetouch(w, one.id, HEAL);
  const batchId = w.exporter.exportPhotos([a!.id, b!.id], template(CLIENT), "local");
  await w.exporter.idle();
  // Either of the two may take the one credit.
  const [paid, refused] = rows(w, batchId).sort((one, other) => one.status.localeCompare(other.status));
  assert.deepEqual([paid!, refused!].map((r) => [r.status, r.message]), [["done", null], ["failed", CREDITS_USED]]);
  assert.equal(lw.licence.state().pending, 1);

  // The same photo twice needs one credit, which is spent already.
  const again = w.exporter.exportPhotos([paid!.photoId, paid!.photoId], template(CLIENT, { suffix: "_Again" }), "local");
  await w.exporter.idle();
  assert.deepEqual(rows(w, again).map((r) => r.status), ["done", "done"]);
}));

test("with a real Licence online: an empty budget syncs and the export goes ahead", licensed(1, async (w, lw) => {
  lw.server.budget = 20;
  const folder = join(w.dir, "photos");
  const a = photo(w, folder, "A.jpg");
  const b = photo(w, folder, "B.jpg");
  setRetouch(w, a.id, HEAL);
  setRetouch(w, b.id, HEAL);
  const batchId = w.exporter.exportPhotos([a.id, b.id], template(CLIENT), "local");
  await w.exporter.idle();
  await lw.licence.sync(); // the sync batchFinished started

  assert.deepEqual(rows(w, batchId).map((r) => r.status), ["done", "done"]);
  // B found the budget empty: one renew sent A's spend and brought a new budget, then B was spent from it.
  assert.deepEqual(renews(lw)[0]!.body.ledger.map((e) => e.photoKey), [a.sha256]);
  assert.deepEqual(lw.server.paidPhotos, [a.sha256, b.sha256]);
  assert.equal(lw.licence.state().pending, 0);
  assert.equal(w.gate.finished, 1);
}));

// ---------------------------------------------------------------- .urxm

const URXM_KEY = Buffer.alloc(32, 7); // A test key, never the real one.
const STUCK = "The leftover file of this export couldn’t be deleted yet, so it can’t be tried again. Check that its folder is there and not in use, then try again.";
const NO_KEY = "This version of Ultimate Retoucher cannot write or open .urxm files.";
const DAMAGED = "This .urxm file is damaged or was changed, so it cannot be opened.";
const URXM_OPTIONS: Partial<ExporterOptions> = { urxmKey: () => URXM_KEY, appVersion: "9.9.9-test" };
const urxmTemplate = () => template("ready-print-tiff", { fileType: "urxm" }); // _Print, 16-bit, Adobe RGB
const oneTiff = (folder: string) => {
  const [name, ...more] = parts(folder);
  assert.equal(more.length, 0);
  return join(folder, name!);
};

/** Writes a TIFF of about 64 KB into the part file and answers as the engine does; `lie` changes the answer. */
class TiffEngine implements EngineLike {
  calls: ExportArgs[] = [];
  made: Buffer[] = [];
  lie: Partial<ExportResult> = {};
  onWritten: ((part: string) => void) | null = null;

  async request<T>(_cmd: string, args: object): Promise<T> {
    const call = args as ExportArgs;
    this.calls.push(call);
    const bytes = Buffer.concat([Buffer.from("II*\0"), randomBytes(65_536)]);
    this.made.push(bytes);
    writeFileSync(call.part, bytes);
    this.onWritten?.(call.part);
    return { width: 40, height: 30, bits: 16, bytes: bytes.length, sha256: sha256(bytes), format: "tiff", ...this.lie } as T;
  }
}

/** A world whose exporter uses a TiffEngine and the test key. */
const urxmSetup = (run: (w: World, tiffs: TiffEngine) => Promise<void>, o: Partial<ExporterOptions> = {}) => () => {
  const tiffs = new TiffEngine();
  return setup((w) => run(w, tiffs), { exporter: { ...URXM_OPTIONS, pool: poolOf(tiffs), ...o } })();
};

test("a URXM export is the engine's TIFF, encrypted, and only that is left", urxmSetup(async (w, tiffs) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  setRetouch(w, one.id, HEAL);
  // When the file is paid for, just before it gets its name, the plain TIFF is already gone.
  let atSpend: Buffer | null = null;
  let recorded: string | null = null;
  w.gate.onSpend = () => {
    const part = oneTiff(folder);
    atSpend = readFileSync(part);
    recorded = w.library.unfinishedExports()[0]!.partPath;
    assert.equal(recorded, part);
  };

  const batchId = w.exporter.exportPhotos([one.id], urxmTemplate(), "local");
  await w.exporter.idle();

  const [row] = rows(w, batchId);
  const target = join(folder, "IMG_1_Print.urxm");
  assert.deepEqual([row!.status, row!.message, row!.targetPath, row!.partPath], ["done", null, target, null]);
  assert.deepEqual(readdirSync(folder).sort(), ["IMG_1.jpg", "IMG_1_Print.urxm"]);
  assert.equal(tiffs.calls.length, 1);
  assert.deepEqual(tiffs.calls[0]!.template, { ...urxmTemplate().body, fileType: "tiff" });
  assert.match(basename(tiffs.calls[0]!.part), PART);

  const file = readFileSync(target);
  assert.equal(file.subarray(0, 4).toString("latin1"), "URXM");
  assert.equal(file.includes(tiffs.made[0]!.subarray(0, 64)), false);
  assert.deepEqual(atSpend, file);
  assert.match(basename(recorded!), PART);
  assert.deepEqual(await verifyFile(target, { key: URXM_KEY }), {
    profile: "adobe-rgb", width: 40, height: 30, bits: 16, sha256: sha256(tiffs.made[0]!), app: "9.9.9-test",
  });
  assert.equal(row!.sha256, sha256(file));
  assert.notEqual(row!.sha256, sha256(tiffs.made[0]!));
}));

test("a URXM export takes the next free name", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  writeFileSync(join(folder, "IMG_1_Print.urxm"), "mine");
  const batchId = w.exporter.exportPhotos([one.id], urxmTemplate(), "local");
  await w.exporter.idle();
  assert.equal(rows(w, batchId)[0]!.targetPath, join(folder, "IMG_1_Print-2.urxm"));
  assert.equal(text(join(folder, "IMG_1_Print.urxm")), "mine");
}));

test("a URXM export without an app version says so in the file", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  w.exporter.exportPhotos([photo(w, folder, "IMG_1.jpg").id], urxmTemplate(), "local");
  await w.exporter.idle();
  assert.equal((await readHeader(join(folder, "IMG_1_Print.urxm"))).header.app, "unknown");
}, { appVersion: undefined }));

test("without a key a URXM export fails before anything is asked or written; a RAW is not developed", urxmSetup(async (w, tiffs) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const raw = rawPhoto(w, folder, "IMG_2.CR3", RECIPE_A, RECIPE_B);
  const batchId = w.exporter.exportPhotos([one.id, raw.id], urxmTemplate(), "local");
  await w.exporter.idle();
  for (const row of rows(w, batchId)) {
    assert.deepEqual([row.status, row.message, row.partPath, row.targetPath], ["failed", NO_KEY, null, null]);
  }
  assert.deepEqual(tiffs.calls, []);
  assert.deepEqual(w.gate.calls, []);
  assert.deepEqual(readdirSync(folder).sort(), ["IMG_1.jpg", "IMG_2.CR3"]);
}, { urxmKey: () => null }));

test("an engine that fails midway leaves no file of a URXM export", urxmSetup(async (w, tiffs) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  tiffs.onWritten = () => { throw new RetouchError("engine_stopped", STOPPED); };
  const batchId = w.exporter.exportPhotos([one.id], urxmTemplate(), "local");
  await w.exporter.idle();
  const [row] = rows(w, batchId);
  assert.deepEqual([row!.status, row!.message, row!.partPath, row!.targetPath], ["failed", STOPPED, null, null]);
  assert.deepEqual(readdirSync(folder), ["IMG_1.jpg"]);
}));

test("a URXM file that does not match what the engine reported fails, spends nothing and leaves no file; a retry works", urxmSetup(async (w, tiffs) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  setRetouch(w, one.id, HEAL);
  tiffs.lie = { sha256: "0".repeat(64) };
  const batchId = w.exporter.exportPhotos([one.id], urxmTemplate(), "local");
  await w.exporter.idle();
  const [row] = rows(w, batchId);
  assert.deepEqual([row!.status, row!.message, row!.partPath, row!.targetPath, row!.sha256], ["failed", DAMAGED, null, null, null]);
  assert.deepEqual(readdirSync(folder), ["IMG_1.jpg"]);
  assert.equal(w.gate.spends.length, 0);

  tiffs.lie = {};
  await w.exporter.retry(row!.id);
  await w.exporter.idle();
  assert.equal(w.library.export(row!.id)!.status, "done");
  assert.deepEqual(readdirSync(folder).sort(), ["IMG_1.jpg", "IMG_1_Print.urxm"]);
}));

test("a URXM export cancelled while it is encrypted leaves no file", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  setRetouch(w, one.id, HEAL);
  const open = fs.open;
  let cancelled = false;
  // The encrypted part is the first file made with "wx".
  const spy = mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    if (args[1] === "wx" && !cancelled) {
      cancelled = true;
      w.exporter.cancel(w.library.unfinishedExports()[0]!.id);
    }
    return open(...args);
  });
  syncBuiltinESMExports();
  try {
    const batchId = w.exporter.exportPhotos([one.id], urxmTemplate(), "local");
    await w.exporter.idle();
    const [row] = rows(w, batchId);
    assert.equal(cancelled, true);
    assert.deepEqual([row!.status, row!.message, row!.partPath], ["stopped", "Cancelled.", null]);
    assert.deepEqual(readdirSync(folder), ["IMG_1.jpg"]);
    assert.equal(w.gate.spends.length, 0);
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
}));

test("a full disk while encrypting gives the no-space words and leaves no file", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const open = fs.open;
  const spy = mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    if (args[1] === "wx") throw Object.assign(new Error("full"), { code: "ENOSPC" });
    return open(...args);
  });
  syncBuiltinESMExports();
  try {
    const batchId = w.exporter.exportPhotos([one.id], urxmTemplate(), "local");
    await w.exporter.idle();
    const [row] = rows(w, batchId);
    assert.deepEqual([row!.status, row!.message], ["failed", "There isn’t enough free space in “photos”."]);
    assert.deepEqual(readdirSync(folder), ["IMG_1.jpg"]);
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
}));

test("recover removes both part files of a URXM export, and no other export's", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const add = () => w.library.addExports(randomUUID(), [{
    photoId: one.id, kind: "export", templateId: null, template: urxmTemplate().body, retouch: null, raw: null,
  }])[0]!;
  const tiffPart = () => join(folder, `.IMG_1_Print.urxm.${randomUUID()}.part`);
  const [both, onlyUrxm, moved, other] = [tiffPart(), tiffPart(), tiffPart(), tiffPart()];
  const [bothUrxm, leftUrxm, movedUrxm, otherUrxm] = [both, onlyUrxm, moved, other].map((part) => urxmPartFor(part!));
  for (const path of [both!, bothUrxm!, leftUrxm!, movedUrxm!, other!, otherUrxm!]) writeFileSync(path, "x");
  // Closed while encrypting; closed right after the TIFF was deleted; closed after the encrypted part was recorded.
  const ids = [both!, onlyUrxm!, movedUrxm!].map((partPath) => {
    const row = add();
    w.library.updateExport(row.id, { status: "working", partPath });
    return row.id;
  });

  await w.exporter.recover();

  for (const id of ids) {
    const row = w.library.export(id)!;
    assert.deepEqual([row.status, row.message, row.partPath], ["waiting", null, null]);
  }
  assert.deepEqual(readdirSync(folder).sort(), ["IMG_1.jpg", basename(other!), basename(otherUrxm!)].sort());
}));

/** A failed .urxm row of `one` that still names `partPath`. */
function failedUrxm(w: World, one: PhotoRow, partPath: string): string {
  const [row] = w.library.addExports(randomUUID(), [{
    photoId: one.id, kind: "export", templateId: null, template: urxmTemplate().body, retouch: null, raw: null,
  }]);
  w.library.updateExport(row!.id, { status: "failed", message: GENERIC, partPath });
  return row!.id;
}

test("recover deletes the part files a failed URXM export left, and the item stays failed", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const tiff = join(folder, `.IMG_1_Print.urxm.${randomUUID()}.part`);
  const encrypted = urxmPartFor(tiff);
  writeFileSync(tiff, "II*\0plain");
  writeFileSync(encrypted, "x");
  const id = failedUrxm(w, one, tiff);

  await w.exporter.recover();

  assert.deepEqual([existsSync(tiff), existsSync(encrypted)], [false, false]);
  const row = w.library.export(id)!;
  assert.deepEqual([row.status, row.message, row.partPath], ["failed", GENERIC, null]);
  assert.deepEqual(w.library.exportsWithPart(), []);
}));

test("recover never deletes a file a failed row names that is not a part file", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const other = join(folder, "Holiday.tif");
  writeFileSync(other, "keep me");
  const id = failedUrxm(w, one, other);

  await w.exporter.recover();

  assert.equal(text(other), "keep me");
  assert.deepEqual(readdirSync(folder).sort(), ["Holiday.tif", "IMG_1.jpg"]);
  const row = w.library.export(id)!;
  assert.deepEqual([row.status, row.message, row.partPath], ["failed", GENERIC, other]);
  assert.ok(w.logs.length > 0);
}));

test("recover keeps the path of a leftover part file while its folder is not there, and deletes it at a later start", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const tiff = join(folder, `.IMG_1_Print.urxm.${randomUUID()}.part`);
  writeFileSync(tiff, "II*\0plain");
  const id = failedUrxm(w, one, tiff);
  const away = join(w.dir, "unplugged");
  renameSync(folder, away);

  await w.exporter.recover();
  assert.deepEqual([w.library.export(id)!.status, w.library.export(id)!.partPath], ["failed", tiff]);

  renameSync(away, folder);
  await w.exporter.recover();
  assert.equal(existsSync(tiff), false);
  assert.deepEqual([w.library.export(id)!.status, w.library.export(id)!.partPath], ["failed", null]);
}));

test("recover keeps a failed URXM export's part path while its folder does not exist, and deletes both parts once it does", urxmSetup(async (w) => {
  const folder = join(w.dir, "drive");
  const one = photo(w, folder, "IMG_1.jpg");
  rmSync(folder, { recursive: true });
  const tiff = join(folder, `.IMG_1_Print.urxm.${randomUUID()}.part`);
  const encrypted = urxmPartFor(tiff);
  const id = failedUrxm(w, one, tiff);

  await w.exporter.recover();
  assert.deepEqual([w.library.export(id)!.status, w.library.export(id)!.partPath], ["failed", tiff]);
  assert.equal(w.logs.length, 1);

  mkdirSync(folder);
  writeFileSync(tiff, "II*\0plain");
  writeFileSync(encrypted, "x");
  await w.exporter.recover();
  assert.deepEqual([existsSync(tiff), existsSync(encrypted)], [false, false]);
  assert.deepEqual([w.library.export(id)!.status, w.library.export(id)!.partPath], ["failed", null]);
}));

test("an unfinished URXM export keeps its part path through recover and a retry while its folder is away", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const tiff = join(folder, `.IMG_1_Print.urxm.${randomUUID()}.part`);
  writeFileSync(tiff, "II*\0plain");
  const id = failedUrxm(w, one, tiff);
  w.library.updateExport(id, { status: "working" });
  const away = join(w.dir, "unplugged");
  renameSync(folder, away);

  await w.exporter.recover();
  assert.deepEqual([w.library.export(id)!.status, w.library.export(id)!.partPath], ["waiting", tiff]);
  // Resumed while the folder is away it does not run: its row would forget the plain TIFF. A retry says the same.
  w.exporter.resume();
  await w.exporter.idle();
  const stuck = () => [w.library.export(id)!.status, w.library.export(id)!.partPath, w.library.export(id)!.message];
  assert.deepEqual(stuck(), ["failed", tiff, STUCK]);
  await w.exporter.retry(id);
  await w.exporter.idle();
  assert.deepEqual(stuck(), ["failed", tiff, STUCK]);

  renameSync(away, folder);
  await w.exporter.recover();
  assert.equal(existsSync(tiff), false);
  assert.equal(w.library.export(id)!.partPath, null);
}));

for (const how of ["recover", "retry"] as const) {
  test(`${how} deletes a leftover from the folder it was written in after the photo was moved, and nothing in the new folder`, urxmSetup(async (w) => {
    const [a, b] = [join(w.dir, "a"), join(w.dir, "b")];
    const one = photo(w, a, "IMG_1.jpg");
    const tiff = join(a, `.IMG_1_Print.urxm.${randomUUID()}.part`);
    const encrypted = urxmPartFor(tiff);
    writeFileSync(tiff, "II*\0plain");
    writeFileSync(encrypted, "x");
    const id = failedUrxm(w, one, tiff);
    mkdirSync(b);
    renameSync(one.path, join(b, "IMG_1.jpg")); // Find… then points the photo at it.
    w.library.updatePhoto(one.id, { path: join(b, "IMG_1.jpg") });
    const other = `.IMG_1_Print.urxm.${randomUUID()}.part`;
    writeFileSync(join(b, other), "not the recorded part");

    if (how === "recover") await w.exporter.recover();
    else await w.exporter.retry(id);
    await w.exporter.idle();

    assert.deepEqual(readdirSync(a), []);
    const row = w.library.export(id)!;
    assert.deepEqual([row.status, row.partPath], [how === "recover" ? "failed" : "done", null]);
    assert.deepEqual(readdirSync(b).sort(), [other, "IMG_1.jpg", ...(how === "retry" ? ["IMG_1_Print.urxm"] : [])].sort());
  }));
}

test("an export that fails after its photo was moved deletes its part from the folder it was written in", urxmSetup(async (w, tiffs) => {
  const [a, b] = [join(w.dir, "a"), join(w.dir, "b")];
  const one = photo(w, a, "IMG_1.jpg");
  mkdirSync(b);
  tiffs.onWritten = () => {
    w.library.updatePhoto(one.id, { path: join(b, "IMG_1.jpg") });
    throw new RetouchError("engine_stopped", STOPPED);
  };
  const batchId = w.exporter.exportPhotos([one.id], urxmTemplate(), "local");
  await w.exporter.idle();
  const [row] = rows(w, batchId);
  assert.deepEqual([row!.status, row!.partPath], ["failed", null]);
  assert.deepEqual([readdirSync(a), readdirSync(b)], [["IMG_1.jpg"], []]);
}));

test("recover clears the part path of a failed export that is not URXM when its folder does not exist", setup(async (w) => {
  const folder = join(w.dir, "drive");
  const one = photo(w, folder, "IMG_1.jpg");
  rmSync(folder, { recursive: true });
  const [row] = w.library.addExports(randomUUID(), [{
    photoId: one.id, kind: "export", templateId: CLIENT, template: template(CLIENT).body, retouch: null, raw: null,
  }]);
  w.library.updateExport(row!.id, {
    status: "failed", message: GENERIC, partPath: join(folder, `.IMG_1_Final.jpg.${randomUUID()}.part`),
  });

  await w.exporter.recover();

  assert.deepEqual([w.library.export(row!.id)!.status, w.library.export(row!.id)!.partPath], ["failed", null]);
}));

test("a plain TIFF that cannot be deleted fails the URXM export, and its path is not forgotten", urxmSetup(async (w, tiffs) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const unlink = fs.unlink;
  let locked = true;
  const spy = mock.method(fs, "unlink", async (path: string) => {
    if (locked && path === tiffs.calls[0]?.part) throw Object.assign(new Error("locked"), { code: "EBUSY" });
    return unlink(path);
  });
  try {
    const batchId = w.exporter.exportPhotos([one.id], urxmTemplate(), "local");
    await w.exporter.idle();
    const [row] = rows(w, batchId);
    const part = tiffs.calls[0]!.part;
    assert.deepEqual([row!.status, row!.message, row!.partPath], ["failed", GENERIC, part]);
    assert.deepEqual(readdirSync(folder).sort(), [basename(part), "IMG_1.jpg"].sort());

    // Still locked: a retry leaves the item failed. Free again: the retry deletes it and exports.
    await w.exporter.retry(row!.id);
    await w.exporter.idle();
    assert.deepEqual([w.library.export(row!.id)!.status, w.library.export(row!.id)!.partPath], ["failed", part]);
    locked = false;
    await w.exporter.retry(row!.id);
    await w.exporter.idle();
    assert.equal(w.library.export(row!.id)!.status, "done");
    assert.deepEqual(readdirSync(folder).sort(), ["IMG_1.jpg", "IMG_1_Print.urxm"]);
  } finally {
    spy.mock.restore();
  }
}));

test("a retry of a URXM export whose leftover TIFF cannot be deleted does not run, and says why", urxmSetup(async (w, tiffs) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const tiff = join(folder, `.IMG_1_Print.urxm.${randomUUID()}.part`);
  mkdirSync(tiff); // A folder of that name: unlink refuses it.
  const id = failedUrxm(w, one, tiff);

  await w.exporter.retry(id);
  await w.exporter.idle();

  const row = w.library.export(id)!;
  assert.deepEqual([row.status, row.partPath, row.message], ["failed", tiff, STUCK]);
  assert.equal(tiffs.calls.length, 0);
}));

test("recover clears the stuck message with the path once the leftover is deleted, and keeps any other message", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const [stuckPart, otherPart] = [0, 1].map(() => join(folder, `.IMG_1_Print.urxm.${randomUUID()}.part`));
  mkdirSync(stuckPart!); // A folder of that name: unlink refuses it.
  writeFileSync(otherPart!, "II*\0plain");
  const [stuck, other] = [failedUrxm(w, one, stuckPart!), failedUrxm(w, one, otherPart!)];
  await w.exporter.retry(stuck!);
  assert.equal(w.library.export(stuck!)!.message, STUCK);
  rmSync(stuckPart!, { recursive: true });
  writeFileSync(stuckPart!, "II*\0plain");

  await w.exporter.recover();

  const state = (id: string) => {
    const row = w.library.export(id)!;
    return [row.status, row.partPath, row.message];
  };
  assert.deepEqual([existsSync(stuckPart!), existsSync(otherPart!)], [false, false]);
  assert.deepEqual(state(stuck!), ["failed", null, null]);
  assert.deepEqual(state(other!), ["failed", null, GENERIC]);
}));

test("clearing a session ends its running and waiting exports and removes their part files; another session's export goes on", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const [one, two] = [photo(w, folder, "IMG_1.jpg"), photo(w, folder, "IMG_2.jpg")];
  const otherSession = w.library.addSession("Other", "folder").id;
  const otherFolder = join(w.dir, "other");
  mkdirSync(otherFolder);
  writeFileSync(join(otherFolder, "IMG_3.jpg"), "three");
  const three = w.library.addPhoto(otherSession, join(otherFolder, "IMG_3.jpg"), "IMG_3.jpg");
  w.library.updatePhoto(three.id, { status: "ready", format: "jpeg", width: 40, height: 30, bits: 8 });
  const old = join(folder, `.IMG_2_Print.urxm.${randomUUID()}.part`); // Left by an earlier export that failed.
  writeFileSync(old, "II*\0plain");
  failedUrxm(w, two, old);
  w.engine.plan = ["hang"];
  const batchId = w.exporter.exportPhotos([one.id, two.id], urxmTemplate(), "local");
  w.exporter.exportPhotos([three.id], urxmTemplate(), "local");
  await w.engine.asked(1);
  await until(() => parts(folder).length === 2);

  assert.equal(await w.exporter.clearSession(w.sessionId), true);

  assert.deepEqual(readdirSync(folder).sort(), ["IMG_1.jpg", "IMG_2.jpg"]);
  assert.deepEqual(rows(w, batchId).map((r) => [r.status, r.message, r.partPath]), [["stopped", "Cancelled.", null], ["stopped", "Cancelled.", null]]);
  w.library.removeSession(w.sessionId);
  assert.deepEqual(w.library.exports(w.sessionId), []);
  await w.exporter.idle();
  assert.equal(w.library.exports(otherSession)[0]!.status, "done");
  assert.deepEqual(readdirSync(otherFolder).sort(), ["IMG_3.jpg", "IMG_3_Print.urxm"]);
  assert.equal(w.engine.calls.length, 2);
}, { exporter: URXM_OPTIONS }));

test("clearing a session removes both part files of an export that is being encrypted", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const open = fs.open;
  let cleared: Promise<boolean> | null = null;
  const spy = mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    const file = await open(...args);
    if (args[1] === "wx") cleared ??= w.exporter.clearSession(w.sessionId);
    return file;
  });
  syncBuiltinESMExports();
  try {
    w.exporter.exportPhotos([one.id], urxmTemplate(), "local");
    await w.exporter.idle();
    assert.equal(await cleared, true);
    assert.deepEqual(readdirSync(folder), ["IMG_1.jpg"]);
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
}));

test("a session with a leftover that cannot be deleted is not cleared, and its rows keep the path", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const tiff = join(folder, `.IMG_1_Print.urxm.${randomUUID()}.part`);
  mkdirSync(tiff); // A folder of that name: unlink refuses it.
  const id = failedUrxm(w, one, tiff);

  assert.equal(await w.exporter.clearSession(w.sessionId), false);
  const row = w.library.export(id)!;
  assert.deepEqual([row.status, row.message, row.partPath], ["failed", GENERIC, tiff]);
  assert.equal(existsSync(tiff), true);
  assert.equal(w.library.photos(w.sessionId).length, 1);

  rmSync(tiff, { recursive: true });
  writeFileSync(tiff, "II*\0plain");
  assert.equal(await w.exporter.clearSession(w.sessionId), true);
  assert.deepEqual([existsSync(tiff), w.library.export(id)!.partPath], [false, null]);
}));

/** A failed .urxm row whose part files were in folder "a", which is not there anymore; the photo is now in folder "b". */
function movedAway(w: World, change: Partial<TemplateBody> = {}) {
  const [a, b] = [join(w.dir, "a"), join(w.dir, "b")];
  const one = photo(w, a, "IMG_1.jpg");
  const tiff = join(a, `.IMG_1_Print.urxm.${randomUUID()}.part`);
  const encrypted = urxmPartFor(tiff);
  writeFileSync(tiff, "II*\0plain");
  writeFileSync(encrypted, "x");
  const [row] = w.library.addExports(randomUUID(), [{
    photoId: one.id, kind: "export", templateId: null, template: { ...urxmTemplate().body, ...change }, retouch: null, raw: null,
  }]);
  w.library.updateExport(row!.id, { status: "failed", message: GENERIC, partPath: tiff });
  renameSync(a, b); // The drive is back under another letter, and Find… points the photo at it.
  w.library.updatePhoto(one.id, { path: join(b, "IMG_1.jpg") });
  return { id: row!.id, a, b, tiff, names: [basename(tiff), basename(encrypted)] };
}
const FOLDER_A_AWAY = { code: "export_left", message: "The folder “a” isn’t there anymore. Connect it, then try again." };

for (const how of ["recover", "clearSession", "retry"] as const) {
  test(`${how} deletes a URXM leftover from the photo's folder when the recorded folder is not there, and no other file`, urxmSetup(async (w) => {
    const { id, b } = movedAway(w);
    const other = `.IMG_1_Print.urxm.${randomUUID()}.part`;
    writeFileSync(join(b, other), "another export's");
    writeFileSync(join(b, "Holiday.tif"), "keep me");

    if (how === "recover") await w.exporter.recover();
    else if (how === "retry") await w.exporter.retry(id);
    else assert.equal(await w.exporter.clearSession(w.sessionId), true);
    await w.exporter.idle();

    assert.deepEqual(readdirSync(b).sort(), [other, "Holiday.tif", "IMG_1.jpg", ...(how === "retry" ? ["IMG_1_Print.urxm"] : [])].sort());
    assert.deepEqual([text(join(b, other)), text(join(b, "Holiday.tif"))], ["another export's", "keep me"]);
    const row = w.library.export(id)!;
    assert.deepEqual([row.status, row.partPath], [how === "retry" ? "done" : "failed", null]);
  }));
}

test("a URXM leftover stays while neither its folder nor the photo's is there, and clearing the session names its folder", urxmSetup(async (w) => {
  const { id, b, tiff, names } = movedAway(w);
  const away = join(w.dir, "unplugged");
  renameSync(b, away);

  await w.exporter.recover();
  await assert.rejects(w.exporter.clearSession(w.sessionId), FOLDER_A_AWAY);

  assert.equal(w.library.export(id)!.partPath, tiff);
  assert.deepEqual(readdirSync(away).sort(), [...names, "IMG_1.jpg"].sort());
}));

test("a URXM leftover that is not in the photo's folder either is not taken for deleted", urxmSetup(async (w) => {
  const { id, a, b, tiff, names } = movedAway(w);
  // The photo is a copy on another drive: the leftover is still on the one that is away.
  const away = join(w.dir, "unplugged");
  mkdirSync(away);
  for (const name of names) renameSync(join(b, name), join(away, name));

  await w.exporter.recover();
  await assert.rejects(w.exporter.clearSession(w.sessionId), FOLDER_A_AWAY);
  assert.equal(w.library.export(id)!.partPath, tiff);

  renameSync(away, a);
  assert.equal(await w.exporter.clearSession(w.sessionId), true);
  assert.deepEqual([readdirSync(a), w.library.export(id)!.partPath], [[], null]);
}));

test("a URXM leftover found in the photo's folder that cannot be deleted is left, and the folder is not blamed", urxmSetup(async (w) => {
  const { id, b, tiff, names } = movedAway(w);
  rmSync(join(b, names[0]!));
  mkdirSync(join(b, names[0]!)); // A folder of that name: unlink refuses it.

  assert.equal(await w.exporter.clearSession(w.sessionId), false);
  assert.equal(w.library.export(id)!.partPath, tiff);
  assert.deepEqual(readdirSync(b).sort(), [names[0]!, "IMG_1.jpg"].sort());
}));

test("a URXM leftover of a chosen folder that is not there is not looked for beside the photo, and the folder is named", urxmSetup(async (w) => {
  const { id, b, tiff, names } = movedAway(w, { folder: { mode: "chosen", path: join(w.dir, "a") } });

  await w.exporter.recover();
  await assert.rejects(w.exporter.clearSession(w.sessionId), FOLDER_A_AWAY);

  assert.equal(w.library.export(id)!.partPath, tiff);
  assert.deepEqual(readdirSync(b).sort(), [...names, "IMG_1.jpg"].sort());
}));

/** A failed .urxm row whose recorded folder "a" is there without the part files; the photo is now in folder "b". */
function movedPhoto(w: World, change: Partial<TemplateBody> = {}) {
  const moved = movedAway(w, change);
  mkdirSync(moved.a);
  return moved;
}

for (const how of ["recover", "clearSession"] as const) {
  test(`${how} deletes a URXM leftover that moved with its photo while the recorded folder is still there, and no other file`, urxmSetup(async (w) => {
    const { id, b } = movedPhoto(w);
    writeFileSync(join(b, "Holiday.tif"), "keep me");

    if (how === "recover") await w.exporter.recover();
    else assert.equal(await w.exporter.clearSession(w.sessionId), true);

    assert.deepEqual(readdirSync(b).sort(), ["Holiday.tif", "IMG_1.jpg"]);
    assert.equal(text(join(b, "Holiday.tif")), "keep me");
    assert.equal(w.library.export(id)!.partPath, null);
  }));

  test(`${how} forgets a URXM leftover that is in neither the recorded folder nor the photo's, when both are there`, urxmSetup(async (w) => {
    const { id, b, names } = movedPhoto(w);
    for (const name of names) rmSync(join(b, name));

    if (how === "recover") await w.exporter.recover();
    else assert.equal(await w.exporter.clearSession(w.sessionId), true);

    assert.equal(w.library.export(id)!.partPath, null);
  }));
}

test("a URXM leftover not in the recorded folder is kept while the photo's folder is not there, and that folder is named", urxmSetup(async (w) => {
  const { id, b, tiff } = movedPhoto(w);
  const away = join(w.dir, "unplugged");
  renameSync(b, away);

  await w.exporter.recover();
  assert.equal(w.library.export(id)!.partPath, tiff);
  await assert.rejects(w.exporter.clearSession(w.sessionId), {
    code: "export_left", message: "The folder “b” isn’t there anymore. Connect it, then try again.",
  });
  assert.equal(w.library.export(id)!.partPath, tiff);

  renameSync(away, b);
  assert.equal(await w.exporter.clearSession(w.sessionId), true);
  assert.deepEqual([readdirSync(b), w.library.export(id)!.partPath], [["IMG_1.jpg"], null]);
}));

for (const how of ["recover", "clearSession"] as const) {
  test(`${how} deletes a URXM leftover from its recorded folder and forgets it, also when the photo's folder is not there`, urxmSetup(async (w) => {
    const { id, a, b, names } = movedPhoto(w);
    for (const name of names) renameSync(join(b, name), join(a, name));
    renameSync(b, join(w.dir, "unplugged"));

    if (how === "recover") await w.exporter.recover();
    else assert.equal(await w.exporter.clearSession(w.sessionId), true);

    assert.deepEqual([readdirSync(a), w.library.export(id)!.partPath], [[], null]);
  }));
}

test("a URXM leftover of a chosen folder that is there without it is forgotten, and the photo's folder is not touched", urxmSetup(async (w) => {
  const { id, b, names } = movedPhoto(w, { folder: { mode: "chosen", path: join(w.dir, "a") } });

  assert.equal(await w.exporter.clearSession(w.sessionId), true);

  assert.equal(w.library.export(id)!.partPath, null);
  assert.deepEqual(readdirSync(b).sort(), [...names, "IMG_1.jpg"].sort());
}));

test("clearing a session clears the stuck message of a leftover that is gone, also when another leftover blocks it", urxmSetup(async (w) => {
  const folder = join(w.dir, "photos");
  const one = photo(w, folder, "IMG_1.jpg");
  const [freed, blocked] = [0, 1].map(() => join(folder, `.IMG_1_Print.urxm.${randomUUID()}.part`));
  for (const part of [freed!, blocked!]) mkdirSync(part); // A folder of that name: unlink refuses it.
  const [gone, stuck] = [failedUrxm(w, one, freed!), failedUrxm(w, one, blocked!)];
  await w.exporter.retry(gone!);
  await w.exporter.retry(stuck!);
  assert.equal(w.library.export(gone!)!.message, STUCK);
  rmSync(freed!, { recursive: true });

  assert.equal(await w.exporter.clearSession(w.sessionId), false);

  const state = (id: string) => [w.library.export(id)!.partPath, w.library.export(id)!.message];
  assert.deepEqual(state(gone!), [null, null]);
  assert.deepEqual(state(stuck!), [blocked, STUCK]);
}));

test("an export whose row went with its session makes no part file", async () => {
  let open!: () => void;
  const checked = new Promise<void>((resolve) => { open = resolve; });
  let asked = false;
  const licence: ExportGate = { ...OPEN_GATE, ensureForExport: () => { asked = true; return checked; } };
  const tiffs = new TiffEngine();
  await setup(async (w) => {
    const folder = join(w.dir, "photos");
    w.exporter.exportPhotos([photo(w, folder, "IMG_1.jpg").id], urxmTemplate(), "local");
    await until(() => asked);
    w.library.removeSession(w.sessionId);
    open();
    await w.exporter.idle();
    assert.equal(tiffs.calls.length, 0);
    assert.deepEqual(readdirSync(folder), ["IMG_1.jpg"]);
  }, { licence, exporter: { ...URXM_OPTIONS, pool: poolOf(tiffs) } })();
});

test("closing at quit removes the running export's part file without the engine's reply, and starts nothing more", async () => {
  // Quitting drops the engine's replies: this request never settles.
  const engine: EngineLike = {
    request: (_cmd, args) => {
      writeFileSync((args as ExportArgs).part, "II*\0plain");
      return new Promise(() => undefined);
    },
  };
  await setup(async (w) => {
    const folder = join(w.dir, "photos");
    const ids = ["IMG_1.jpg", "IMG_2.jpg"].map((name) => photo(w, folder, name).id);
    const batchId = w.exporter.exportPhotos(ids, urxmTemplate(), "local");
    await until(() => parts(folder).length === 1);

    await w.exporter.close();

    assert.deepEqual(readdirSync(folder).sort(), ["IMG_1.jpg", "IMG_2.jpg"]);
    // Both are left to the next start.
    assert.deepEqual(rows(w, batchId).map((r) => [r.status, r.message, r.partPath]), [["waiting", null, null], ["waiting", null, null]]);
    await w.exporter.idle();
    assert.deepEqual([w.after, w.gate.finished], [[], 0]);
  }, { exporter: { ...URXM_OPTIONS, pool: poolOf(engine) } })();
});

test("closing at quit keeps the path of a part file that cannot be deleted, for the next start", async () => {
  const engine: EngineLike = {
    request: (_cmd, args) => {
      mkdirSync((args as ExportArgs).part); // A folder of that name: unlink refuses it.
      return new Promise(() => undefined);
    },
  };
  await setup(async (w) => {
    const folder = join(w.dir, "photos");
    const batchId = w.exporter.exportPhotos([photo(w, folder, "IMG_1.jpg").id], urxmTemplate(), "local");
    await until(() => parts(folder).length === 1);
    await w.exporter.close();
    assert.deepEqual(rows(w, batchId).map((r) => [r.status, r.partPath]), [["waiting", oneTiff(folder)]]);
  }, { exporter: { ...URXM_OPTIONS, pool: poolOf(engine) } })();
});

test("closing with nothing running is over at once", urxmSetup(async (w) => {
  await w.exporter.close();
}));

/** A ready .urxm photo, and the TIFF inside it. */
async function urxmPhoto(w: World, folder: string, name: string): Promise<{ one: PhotoRow; plain: Buffer }> {
  const one = photo(w, folder, name, name, { format: "urxm" });
  const plain = Buffer.concat([Buffer.from("II*\0"), randomBytes(65_536)]);
  const tiff = join(w.dir, "plain.tif");
  writeFileSync(tiff, plain);
  rmSync(one.path);
  await encryptFile(tiff, one.path, {
    key: URXM_KEY, header: { profile: "adobe-rgb", width: 40, height: 30, bits: 8, sha256: sha256(plain), app: "9.9.9-test" },
  });
  return { one, plain };
}

test("a .urxm photo keeps its opened TIFF while its export runs, whatever the copy limit; after it the limit applies", async () => {
  let copies!: RawCopies;
  await setup(async (w) => {
    const folder = join(w.dir, "photos");
    const cacheDir = join(w.dir, "cache");
    copies = new RawCopies({ library: w.library, cacheDir, keep: 1 });
    const [a, b, c] = [await urxmPhoto(w, folder, "A.urxm"), await urxmPhoto(w, folder, "B.urxm"), await urxmPhoto(w, folder, "C.urxm")].map((p) => p.one.id);
    const opened = join(cacheDir, a!, "opened.tif");
    // Done, failed and stopped: the pin ends with each.
    for (const end of ["ok", "crash", "hang"] as const) {
      w.engine.calls = [];
      w.engine.plan = [end];
      const batchId = w.exporter.exportPhotos([a!], template("ready-print-tiff"), "local");
      await w.engine.asked(1);
      await copies.remember(b!);
      assert.equal(existsSync(opened), true, `${end}: kept while the export runs`);
      if (end === "hang") w.exporter.cancel(rows(w, batchId)[0]!.id);
      await w.exporter.idle();
      assert.equal(rows(w, batchId)[0]!.status, { ok: "done", crash: "failed", hang: "stopped" }[end]);
      await copies.remember(c!);
      assert.equal(existsSync(opened), false, `${end}: the limit applies again`);
    }
  }, { exporter: { ...URXM_OPTIONS, onUrxmUsed: (id) => copies.remember(id), pinUrxm: (id) => copies.pin(id) } })();
});

test("a full cache disk fails the export of a .urxm photo with its own words, not the export folder's", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const { one } = await urxmPhoto(w, folder, "IMG_1.urxm");
  const open = fs.open;
  const spy = mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    if (args[1] === "wx") throw Object.assign(new Error("full"), { code: "ENOSPC" });
    return open(...args);
  });
  syncBuiltinESMExports();
  try {
    const batchId = w.exporter.exportPhotos([one.id], template("ready-print-tiff"), "local");
    await w.exporter.idle();
    const [row] = rows(w, batchId);
    assert.deepEqual([row!.status, row!.message], [
      "failed", "The disk that holds Ultimate Retoucher’s cache is full, so this file can’t be opened until some space is free.",
    ]);
    assert.equal(w.engine.calls.length, 0);
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
}, { exporter: URXM_OPTIONS }));

test("a .urxm photo is exported from its decrypted TIFF; without its file the export fails", setup(async (w) => {
  const folder = join(w.dir, "photos");
  const { one, plain } = await urxmPhoto(w, folder, "IMG_1.urxm");

  const first = w.exporter.exportPhotos([one.id], template("ready-print-tiff"), "local");
  await w.exporter.idle();
  const opened = join(w.dir, "cache", one.id, "opened.tif");
  assert.deepEqual(w.engine.calls.map((c) => [c.cmd, c.args.source]), [["export", opened]]);
  assert.deepEqual(readFileSync(opened), plain);
  assert.equal(rows(w, first)[0]!.status, "done");

  rmSync(one.path);
  const second = w.exporter.exportPhotos([one.id], template("ready-print-tiff"), "local");
  await w.exporter.idle();
  assert.deepEqual([rows(w, second)[0]!.status, rows(w, second)[0]!.message], ["failed", MISSING]);
  assert.equal(w.engine.calls.length, 1);
}, { exporter: URXM_OPTIONS }));
