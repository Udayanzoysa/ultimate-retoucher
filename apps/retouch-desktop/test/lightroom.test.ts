import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Importer } from "../src/main/importer.ts";
import { Library } from "../src/main/library.ts";
import { deliverArrivals, filesFromArgv, Lightroom, lightroomSessionName, splitArrivals } from "../src/main/lightroom.ts";
import { anyOn, DEFAULT_RETOUCH, readRetouch } from "../src/shared/retouch.ts";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

type Setup = {
  dir: string;
  library: Library;
  lightroom: Lightroom;
  ingested: string[];
  opened: [string, string][];
  put: (name: string, text: string) => string;
  clock: { now: Date };
  /** The notices shown, as [title, lines]. */
  notices: [string, string[]][];
  /** Whether any tool was on when each photo was read. */
  toolsAtIngest: boolean[];
};

function setup(run: (t: Setup) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ur-lightroom-"));
    const library = new Library(join(dir, "sessions.sqlite"));
    try {
      mkdirSync(join(dir, "lr"));
      const ingested: string[] = [];
      const opened: [string, string][] = [];
      const notices: [string, string[]][] = [];
      const toolsAtIngest: boolean[] = [];
      const clock = { now: new Date(2026, 11, 17, 10) };
      // A stub importer: reading a snapshot "works" and records the sha of its bytes, as the real one would.
      const importer = {
        async ingestPhoto(id: string) {
          ingested.push(id);
          const photo = library.photo(id)!;
          toolsAtIngest.push(anyOn(readRetouch(photo.settings.retouch).settings));
          const bytes = readFileSync(photo.snapshotPath ?? photo.path);
          library.updatePhoto(id, { status: "ready", sha256: createHash("sha256").update(bytes).digest("hex") });
        },
      } as unknown as Importer;
      const lightroom = new Lightroom({
        library,
        importer,
        userData: join(dir, "userData"),
        log: () => undefined,
        onOpen: (s, p) => opened.push([s, p]),
        now: () => clock.now,
        notify: (title, lines) => notices.push([title, lines]),
      });
      const put = (name: string, text: string) => {
        const path = join(dir, "lr", name);
        writeFileSync(path, text);
        return path;
      };
      await run({ dir, library, lightroom, ingested, opened, put, clock, notices, toolsAtIngest });
    } finally {
      library.close();
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test("filesFromArgv keeps photo files only", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-argv-"));
  try {
    const tif = join(dir, "IMG_1-Edit.tif");
    writeFileSync(tif, "x");
    writeFileSync(join(dir, "notes.txt"), "x");
    assert.deepEqual(filesFromArgv(["C:\\UR\\Ultimate Retoucher.exe", tif, "--inspect", "notes.txt"], dir, true), [tif]);
    assert.deepEqual(filesFromArgv(["electron.exe", ".", "IMG_1-Edit.tif"], dir, false), [join(dir, "IMG_1-Edit.tif")]);
    assert.deepEqual(filesFromArgv(["electron.exe", ".", "gone.tif"], dir, false), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("session name", () => assert.equal(lightroomSessionName(new Date(2026, 11, 17)), "Lightroom 17 Dec 2026"));

test("first arrival makes today's Lightroom session with a snapshot", setup(async ({ library, lightroom, ingested, opened, put, dir }) => {
  const path = put("IMG_1-Edit.tif", "pixels one");
  await lightroom.arrive([path]);
  const sessions = library.sessions();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0]!.name, "Lightroom 17 Dec 2026");
  assert.equal(sessions[0]!.kind, "lightroom");
  const photo = library.photos(sessions[0]!.id)[0]!;
  assert.equal(photo.path, path);
  assert.equal(photo.snapshotPath, join(dir, "userData", "snapshots", photo.id, "IMG_1-Edit.tif"));
  assert.equal(readFileSync(photo.snapshotPath!, "utf8"), "pixels one");
  assert.deepEqual(ingested, [photo.id]);
  assert.deepEqual(opened, [[sessions[0]!.id, photo.id]]);
  assert.equal(readFileSync(path, "utf8"), "pixels one");
}));

test("a second arrival the same day joins that session", setup(async ({ library, lightroom, opened, put }) => {
  await lightroom.arrive([put("a.tif", "a")]);
  await lightroom.arrive([put("b.tif", "b")]);
  assert.equal(library.sessions().length, 1);
  assert.equal(library.photos(library.sessions()[0]!.id).length, 2);
  assert.equal(opened.length, 2);
}));

test("another day makes another session", setup(async ({ library, lightroom, put, clock }) => {
  await lightroom.arrive([put("a.tif", "a")]);
  clock.now = new Date(2026, 11, 18, 9);
  await lightroom.arrive([put("b.tif", "b")]);
  assert.deepEqual(library.sessions().map((s) => s.name).sort(), ["Lightroom 17 Dec 2026", "Lightroom 18 Dec 2026"]);
}));

test("arrival after save back keeps the snapshot", setup(async ({ library, lightroom, ingested, opened, put }) => {
  const path = put("IMG_1-Edit.tif", "pixels one");
  await lightroom.arrive([path]);
  const photo = library.photos(library.sessions()[0]!.id)[0]!;
  // Save back wrote new bytes into Lightroom's copy.
  writeFileSync(path, "retouched");
  library.updatePhoto(photo.id, { savedBackSha256: sha("retouched"), settings: { look: 1 } });
  const old = new Date(2020, 0, 1);
  utimesSync(photo.snapshotPath!, old, old);
  const before = statSync(photo.snapshotPath!);
  ingested.length = 0;
  await lightroom.arrive([path]);
  const after = statSync(photo.snapshotPath!);
  assert.equal(readFileSync(photo.snapshotPath!, "utf8"), "pixels one");
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.deepEqual(ingested, []);
  assert.equal(library.sessions().length, 1);
  assert.equal(library.photos(library.sessions()[0]!.id).length, 1);
  assert.deepEqual(library.photo(photo.id)!.settings, { look: 1 });
  assert.deepEqual(opened.at(-1), [photo.sessionId, photo.id]);
}));

test("a second Edit in without save back changes nothing", setup(async ({ library, lightroom, ingested, put }) => {
  const path = put("IMG_1-Edit.tif", "pixels one");
  await lightroom.arrive([path]);
  ingested.length = 0;
  await lightroom.arrive([path]);
  assert.deepEqual(ingested, []);
  assert.equal(library.photos(library.sessions()[0]!.id).length, 1);
}));

test("arrival with new content takes a new snapshot and keeps settings", setup(async ({ library, lightroom, ingested, opened, put, dir }) => {
  const path = put("IMG_1-Edit.tif", "pixels one");
  await lightroom.arrive([path]);
  const photo = library.photos(library.sessions()[0]!.id)[0]!;
  library.updatePhoto(photo.id, { savedBackSha256: sha("retouched"), settings: { look: 2 } });
  writeFileSync(path, "pixels two");
  ingested.length = 0;
  await lightroom.arrive([path]);
  const now = library.photo(photo.id)!;
  assert.equal(now.snapshotPath, photo.snapshotPath);
  assert.equal(readFileSync(now.snapshotPath!, "utf8"), "pixels two");
  assert.deepEqual(ingested, [photo.id]);
  assert.deepEqual(now.settings, { look: 2 });
  assert.equal(now.sha256, sha("pixels two"));
  assert.deepEqual(readdirSync(join(dir, "userData", "snapshots", photo.id)), ["IMG_1-Edit.tif"]);
  assert.equal(library.photos(photo.sessionId).length, 1);
  assert.deepEqual(opened.at(-1), [photo.sessionId, photo.id]);
  assert.equal(readFileSync(path, "utf8"), "pixels two");
}));

test("a folder photo at the same path is not a Lightroom photo", setup(async ({ library, lightroom, put }) => {
  const path = put("IMG_1.tif", "pixels one");
  const folder = library.addSession("Folder", "folder");
  library.addPhoto(folder.id, path, "IMG_1.tif");
  await lightroom.arrive([path]);
  assert.equal(library.photos(folder.id)[0]!.snapshotPath, null);
  const lr = library.sessions().find((s) => s.kind === "lightroom")!;
  assert.equal(library.photos(lr.id).length, 1);
}));

test("with several Lightroom hits the newest session is used", setup(async ({ library, lightroom, ingested, opened, put }) => {
  const path = put("IMG_1-Edit.tif", "pixels one");
  const older = library.addSession("Lightroom old", "lightroom");
  const newer = library.addSession("Lightroom new", "lightroom");
  const a = library.addPhoto(older.id, path, "IMG_1-Edit.tif");
  const b = library.addPhoto(newer.id, path, "IMG_1-Edit.tif");
  for (const p of [a, b]) {
    const snap = join(path, "..", `${p.id}.snap`);
    writeFileSync(snap, "old snapshot");
    library.updatePhoto(p.id, { snapshotPath: snap, sha256: sha("old snapshot") });
  }
  await lightroom.arrive([path]);
  assert.deepEqual(ingested, [b.id]);
  assert.deepEqual(opened, [[newer.id, b.id]]);
}));

test("arrivals are processed in order, one at a time, and onOpen gets the last photo", setup(async ({ library, lightroom, opened, put }) => {
  const a = put("a.tif", "a");
  const b = put("b.tif", "b");
  const c = put("c.tif", "c");
  const first = lightroom.arrive([a, b]);
  const second = lightroom.arrive([c]);
  await first;
  const photosAfterFirst = library.photos(library.sessions()[0]!.id).length;
  assert.ok(photosAfterFirst >= 2);
  await second;
  const photos = library.photos(library.sessions()[0]!.id);
  assert.deepEqual(photos.map((p) => p.name), ["a.tif", "b.tif", "c.tif"]);
  assert.equal(opened.length, 2);
  assert.equal(opened[0]![1], photos[1]!.id);
  assert.equal(opened[1]![1], photos[2]!.id);
}));

test("a path that vanished is skipped without throwing", setup(async ({ library, lightroom, opened, put, dir }) => {
  const good = put("good.tif", "g");
  await lightroom.arrive([join(dir, "lr", "gone.tif"), good]);
  const photos = library.photos(library.sessions()[0]!.id);
  assert.deepEqual(photos.map((p) => p.name), ["good.tif"]);
  assert.equal(opened.length, 1);
  await lightroom.arrive([join(dir, "lr", "gone.tif")]);
  assert.equal(opened.length, 1);
}));

test("a failed copy for a new photo leaves no row and no incoming folder, and a retry works", setup(async ({ library, lightroom, put, dir }) => {
  const path = put("IMG_1-Edit.tif", "pixels one");
  const photos = () => library.sessions().flatMap((s) => library.photos(s.id));
  const snapshots = join(dir, "userData", "snapshots");
  // A plain file where the snapshots folder should be makes the copy fail.
  mkdirSync(join(dir, "userData"));
  writeFileSync(snapshots, "in the way");
  await lightroom.arrive([path]);
  assert.deepEqual(photos(), []);
  rmSync(snapshots);
  await lightroom.arrive([path]);
  assert.equal(photos().length, 1);
  assert.equal(readFileSync(photos()[0]!.snapshotPath!, "utf8"), "pixels one");
  assert.deepEqual(readdirSync(snapshots).filter((n) => n.startsWith(".incoming-")), []);
}));

test("argv paths are resolved so slash styles make one path", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-argv-"));
  try {
    const tif = join(dir, "a.tif");
    writeFileSync(tif, "x");
    assert.deepEqual(filesFromArgv(["x", tif.replaceAll("\\", "/")], dir, true), [tif]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const SWITCHED_OFF = "Lightroom sent a changed copy of this photo. Retouch tools were switched off so the retouching isn’t applied twice.";

/** A photo from Lightroom with Heal and Portrait Volume on, saved back (with these tools when `withTools`). */
async function savedBack({ library, lightroom, put }: Setup, withTools: boolean) {
  const path = put("IMG_1-Edit.tif", "pixels one");
  await lightroom.arrive([path]);
  const photo = library.photos(library.sessions()[0]!.id)[0]!;
  const tools = structuredClone(DEFAULT_RETOUCH);
  tools.heal.on = true;
  tools.heal.amount = 70;
  tools.volume.on = true;
  tools.volume.framing = "portrait";
  library.setRetouch(photo.id, tools);
  const [row] = library.addExports("batch-1", [
    { photoId: photo.id, kind: "save-back", templateId: null, template: null, retouch: withTools ? tools : null, raw: null },
  ]);
  library.updateExport(row!.id, { status: "done", sha256: sha("retouched"), finishedAt: new Date().toISOString() });
  writeFileSync(path, "retouched");
  library.updatePhoto(photo.id, { savedBackSha256: sha("retouched") });
  return { path, photo, tools };
}

test("a changed copy after a Save back with tools switches the tools off before it is read, with a notice", setup(async (t) => {
  const { path, photo, tools } = await savedBack(t, true);
  await t.lightroom.arrive([path]); // the copy Save back wrote: nothing changes
  assert.deepEqual(t.notices, []);
  assert.equal(readRetouch(t.library.photo(photo.id)!.settings.retouch).settings.heal.on, true);
  writeFileSync(path, "retouched, then edited in Lightroom");
  t.ingested.length = 0;
  t.toolsAtIngest.length = 0;
  await t.lightroom.arrive([path]);
  const now = readRetouch(t.library.photo(photo.id)!.settings.retouch).settings;
  const off = structuredClone(tools);
  off.heal.on = false;
  off.volume.on = false;
  assert.deepEqual(now, off); // only the switches change
  assert.deepEqual(t.ingested, [photo.id]);
  assert.deepEqual(t.toolsAtIngest, [false]);
  assert.deepEqual(t.notices, [["IMG_1-Edit.tif", [SWITCHED_OFF]]]);
}));

test("a changed copy after a Save back without tools keeps the tools on and shows nothing", setup(async (t) => {
  const { path, photo } = await savedBack(t, false);
  writeFileSync(path, "pixels two");
  await t.lightroom.arrive([path]);
  assert.equal(readRetouch(t.library.photo(photo.id)!.settings.retouch).settings.heal.on, true);
  assert.deepEqual(t.notices, []);
}));

test("splitArrivals puts RAW files apart", () => {
  assert.deepEqual(splitArrivals(["a.tif", "b.CR3", "c.dng", "d.psd"]), { lightroom: ["a.tif", "d.psd"], session: ["b.CR3", "c.dng"] });
});

test("a .urxm opens in a normal session like a RAW, never through Lightroom; a .tif still goes to Lightroom", () => {
  const opened: string[][] = [];
  const sent: string[][] = [];
  deliverArrivals(["a.urxm", "b.tif", "c.CR3", "D.URXM"], {
    openInSession: (files) => { opened.push(files); },
    toLightroom: async (files) => { sent.push(files); },
  }, (what) => assert.fail(what));
  assert.deepEqual(opened, [["a.urxm", "c.CR3", "D.URXM"]]);
  assert.deepEqual(sent, [["b.tif"]]);
});

test("a session opener that throws does not stop the other arrivals", async () => {
  const sent: string[][] = [];
  const reports: string[] = [];
  deliverArrivals(["a.tif", "b.CR3"], {
    openInSession: () => { throw new Error("database is locked"); },
    toLightroom: async (files) => { sent.push(files); },
  }, (what) => reports.push(what));
  await Promise.resolve();
  assert.deepEqual(sent, [["a.tif"]]);
  assert.deepEqual(reports, ["RAW or .urxm files could not be opened:"]);
});
