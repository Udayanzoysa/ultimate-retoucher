import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RetouchError } from "../src/main/errors.ts";
import { Library, rawOf } from "../src/main/library.ts";
import { READY_MADE } from "../src/main/templates.ts";
import { DEFAULT_RECIPE, NOTHING_REPORTED, type RawRecipe } from "../src/shared/raw.ts";
import type { RawSettings } from "../src/shared/raw.ts";
import { DEFAULT_RETOUCH, parseRetouch, readRetouch } from "../src/shared/retouch.ts";
import type { TemplateBody } from "../src/shared/contract.ts";

const body = READY_MADE[0]!.body;

/** Runs `run` with a fresh library in a temp folder, then cleans up. */
function withLibrary(run: (library: Library, file: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "ur-library-"));
  const file = join(dir, "sessions.sqlite");
  const library = new Library(file);
  try {
    run(library, file);
  } finally {
    library.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a new library is version 6 and empty", () => {
  withLibrary((library, file) => {
    assert.deepEqual(library.sessions(), []);
    assert.deepEqual(library.templates(), []);
    assert.deepEqual(library.unfinishedExports(), []);
    assert.equal(library.setting("appearance"), null);
    const raw = new DatabaseSync(file);
    try {
      assert.equal((raw.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, 6);
      assert.equal((raw.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode, "wal");
    } finally {
      raw.close();
    }
  });
});

test("a library from a newer version is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-library-"));
  try {
    const file = join(dir, "sessions.sqlite");
    const raw = new DatabaseSync(file);
    raw.exec("PRAGMA user_version = 7");
    raw.close();
    assert.throws(
      () => new Library(file),
      (error) =>
        error instanceof RetouchError &&
        error.code === "newer" &&
        error.message === "This library was made by a newer version of Ultimate Retoucher.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an existing library opens again with its data", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-library-"));
  try {
    const file = join(dir, "sessions.sqlite");
    const first = new Library(file);
    const made = first.addSession("Wedding", "folder");
    first.close();
    const second = new Library(file);
    assert.equal(second.session(made.id)?.name, "Wedding");
    second.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** The version 1 schema exactly as blueprint step 1 wrote it. */
const SCHEMA_1 = `
CREATE TABLE session (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('folder','lightroom')),
  created_at TEXT NOT NULL, opened_at INTEGER NOT NULL
) STRICT;
CREATE TABLE photo (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  path TEXT NOT NULL, name TEXT NOT NULL, format TEXT, width INTEGER, height INTEGER, bits INTEGER, profile TEXT,
  sha256 TEXT, size INTEGER, mtime_ms INTEGER, snapshot_path TEXT, saved_back_sha256 TEXT,
  settings TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK (status IN ('reading','ready','missing','refused')),
  message TEXT, position INTEGER NOT NULL,
  UNIQUE (session_id, path)
) STRICT;
CREATE INDEX photo_path ON photo(path);
CREATE TABLE template (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, body TEXT NOT NULL, version INTEGER NOT NULL, created_at TEXT NOT NULL
) STRICT;
CREATE TABLE export (
  id TEXT PRIMARY KEY, batch_id TEXT NOT NULL,
  photo_id TEXT NOT NULL REFERENCES photo(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('export','save-back')),
  template_id TEXT, template_body TEXT,
  status TEXT NOT NULL CHECK (status IN ('waiting','working','done','failed','stopped')),
  part_path TEXT, target_path TEXT, sha256 TEXT, message TEXT, created_at TEXT NOT NULL, finished_at TEXT
) STRICT;
CREATE INDEX export_photo ON export(photo_id);
`;

/** The tables and indexes of a library file, and its version. */
function layout(file: string): { version: number; objects: unknown[] } {
  const raw = new DatabaseSync(file);
  try {
    return {
      version: (raw.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
      objects: raw.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name").all().map((row) => ({ ...row })),
    };
  } finally {
    raw.close();
  }
}

test("a version 1 library opens as version 6 with its sessions, photos, templates and exports, and no Appearance saved", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-library-"));
  try {
    const file = join(dir, "sessions.sqlite");
    const session = "11111111-1111-4111-8111-111111111111";
    const photo = "22222222-2222-4222-8222-222222222222";
    const raw = new DatabaseSync(file);
    raw.exec("PRAGMA journal_mode = WAL");
    raw.exec(`${SCHEMA_1}\nPRAGMA user_version = 1`);
    raw.prepare("INSERT INTO session (id, name, kind, created_at, opened_at) VALUES (?, ?, 'folder', ?, ?)")
      .run(session, "Wedding", "2026-12-17T09:00:00.000Z", 1765962000000);
    raw.prepare(
      `INSERT INTO photo (id, session_id, path, name, format, width, height, bits, profile, sha256, size, mtime_ms,
         snapshot_path, saved_back_sha256, settings, status, message, position)
       VALUES (?, ?, 'C:/p/1.jpg', '1.jpg', 'jpeg', 3000, 2000, 8, 'sRGB IEC61966-2.1', 'abc', 99, 1765962000000,
         NULL, NULL, '{"exposure":0.5}', 'ready', NULL, 0)`,
    ).run(photo, session);
    raw.prepare("INSERT INTO template (id, name, body, version, created_at) VALUES ('t1', 'Mine', ?, 3, '2026-12-17T09:00:00.000Z')")
      .run(JSON.stringify(body));
    raw.prepare(
      `INSERT INTO export (id, batch_id, photo_id, kind, template_id, template_body, status, target_path, created_at, finished_at)
       VALUES ('e1', 'b1', ?, 'export', 't1', ?, 'done', 'C:/p/1_Web.jpg', '2026-12-17T09:01:00.000Z', '2026-12-17T09:02:00.000Z')`,
    ).run(photo, JSON.stringify(body));
    raw.close();

    const library = new Library(file);
    try {
      assert.deepEqual(library.sessions(), [
        { id: session, name: "Wedding", kind: "folder", createdAt: "2026-12-17T09:00:00.000Z", openedAt: 1765962000000, photoCount: 1 },
      ]);
      assert.deepEqual(library.photos(session), [{
        id: photo, sessionId: session, path: "C:/p/1.jpg", name: "1.jpg", format: "jpeg", width: 3000, height: 2000, bits: 8,
        profile: "sRGB IEC61966-2.1", sha256: "abc", size: 99, mtimeMs: 1765962000000, snapshotPath: null, savedBackSha256: null,
        settings: { exposure: 0.5 }, status: "ready", message: null, position: 0,
      }]);
      assert.deepEqual(library.templates(), [{ id: "t1", name: "Mine", body, version: 3, createdAt: "2026-12-17T09:00:00.000Z" }]);
      assert.deepEqual(library.exports(session).map((e) => [e.id, e.status, e.targetPath, e.template]), [["e1", "done", "C:/p/1_Web.jpg", body]]);
      assert.equal(library.setting("appearance"), null);
    } finally {
      library.close();
    }
    // The upgraded file has the same tables as a new one.
    const fresh = join(dir, "fresh.sqlite");
    new Library(fresh).close();
    assert.deepEqual(layout(file), layout(fresh));
    assert.equal(layout(file).version, 6);
    const check = new DatabaseSync(file);
    try {
      const columns = (check.prepare("PRAGMA table_info(export)").all() as { name: string }[]).map((c) => c.name);
      assert.ok(columns.includes("raw"));
    } finally {
      check.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a setting is null until it is saved, then keeps its latest value, also after the library opens again", () => {
  withLibrary((library, file) => {
    assert.equal(library.setting("appearance"), null);
    library.setSetting("appearance", "dark");
    assert.equal(library.setting("appearance"), "dark");
    library.setSetting("appearance", "light");
    assert.equal(library.setting("appearance"), "light");
    assert.equal(library.setting("other"), null);
    const again = new Library(file);
    try {
      assert.equal(again.setting("appearance"), "light");
    } finally {
      again.close();
    }
  });
});

test("sessions are listed newest opened first with photo counts", () => {
  withLibrary((library) => {
    const a = library.addSession("A", "folder");
    const b = library.addSession("B", "lightroom");
    const c = library.addSession("C", "folder");
    library.addPhoto(a.id, "C:/p/1.jpg", "1.jpg");
    library.addPhoto(a.id, "C:/p/2.jpg", "2.jpg");
    library.addPhoto(b.id, "C:/p/3.jpg", "3.jpg");
    // Created back to back, so ties on the clock are broken by insertion order.
    assert.deepEqual(library.sessions().map((s) => s.name), ["C", "B", "A"]);
    library.touchSession(a.id);
    const list = library.sessions();
    assert.deepEqual(list.map((s) => [s.name, s.photoCount]), [["A", 2], ["C", 0], ["B", 1]]);
    assert.equal(list[2]!.kind, "lightroom");
    library.renameSession(c.id, "C2");
    assert.equal(library.session(c.id)?.name, "C2");
    assert.equal(library.session("nope"), null);
  });
});

test("session order never depends on the clock", (t) => {
  t.mock.method(Date, "now", () => 1000);
  withLibrary((library) => {
    const a = library.addSession("A", "folder");
    library.touchSession(a.id);
    const b = library.addSession("B", "folder");
    assert.deepEqual(library.sessions().map((s) => s.name), ["B", "A"]);
    const before = library.session(b.id)!.openedAt;
    for (let i = 0; i < 5; i++) library.touchSession(b.id);
    assert.equal(library.session(b.id)!.openedAt, before);
    const c = library.addSession("C", "folder");
    library.touchSession(a.id);
    assert.deepEqual(library.sessions().map((s) => s.name), ["A", "C", "B"]);
    assert.equal(library.session(c.id)!.name, "C");
  });
});

test("the same path is added once per session, and again in another session", () => {
  withLibrary((library) => {
    const a = library.addSession("A", "folder");
    const b = library.addSession("B", "folder");
    const first = library.addPhoto(a.id, "C:/p/1.jpg", "1.jpg");
    const again = library.addPhoto(a.id, "C:/p/1.jpg", "1.jpg");
    const other = library.addPhoto(b.id, "C:/p/1.jpg", "1.jpg");
    assert.equal(again.id, first.id);
    assert.notEqual(other.id, first.id);
    assert.equal(library.photos(a.id).length, 1);
    assert.equal(library.photos(b.id).length, 1);
    assert.equal(first.status, "reading");
    assert.deepEqual(first.settings, {});
  });
});

test("photos keep the order they were added in", () => {
  withLibrary((library) => {
    const s = library.addSession("S", "folder");
    for (const name of ["z.jpg", "a.jpg", "m.jpg"]) library.addPhoto(s.id, `C:/p/${name}`, name);
    assert.deepEqual(library.photos(s.id).map((p) => [p.name, p.position]), [["z.jpg", 0], ["a.jpg", 1], ["m.jpg", 2]]);
  });
});

test("photos can be updated, and only known columns change", () => {
  withLibrary((library) => {
    const s = library.addSession("S", "folder");
    const p = library.addPhoto(s.id, "C:/p/1.jpg", "1.jpg");
    library.updatePhoto(p.id, {
      status: "ready", width: 4000, height: 3000, bits: 8, format: "jpeg", profile: "sRGB", sha256: "abc", size: 99,
      mtimeMs: 1700000000000, snapshotPath: "D:/snap.jpg", savedBackSha256: "def", settings: { exposure: 0.5 }, message: null,
    });
    const got = library.photo(p.id)!;
    assert.equal(got.status, "ready");
    assert.equal(got.width, 4000);
    assert.equal(got.mtimeMs, 1700000000000);
    assert.equal(got.snapshotPath, "D:/snap.jpg");
    assert.equal(got.savedBackSha256, "def");
    assert.deepEqual(got.settings, { exposure: 0.5 });
    library.updatePhoto(p.id, {});
    assert.throws(() => library.updatePhoto(p.id, { position: 5 } as never), /position/);
    assert.throws(() => library.updatePhoto(p.id, { "name = 'x' --": 1 } as never));
    assert.throws(() => library.updatePhoto(p.id, { bogus: undefined } as never), /bogus/);
    assert.equal(library.photo(p.id)!.name, "1.jpg");
  });
});

test("moving a photo onto a path already in its session is refused plainly", () => {
  withLibrary((library) => {
    const s = library.addSession("S", "folder");
    const other = library.addSession("T", "folder");
    const p = library.addPhoto(s.id, "C:/p/1.jpg", "1.jpg");
    library.addPhoto(s.id, "C:/p/2.jpg", "2.jpg");
    library.addPhoto(other.id, "C:/p/3.jpg", "3.jpg");
    assert.throws(
      () => library.updatePhoto(p.id, { path: "C:/p/2.jpg" }),
      (error) =>
        error instanceof RetouchError && error.code === "already_added" &&
        error.message === "That file is already in this session.",
    );
    library.updatePhoto(p.id, { path: "C:/p/1.jpg" });
    library.updatePhoto(p.id, { path: "C:/p/3.jpg" });
    assert.equal(library.photo(p.id)!.path, "C:/p/3.jpg");
  });
});

test("removing a session removes its photos and exports and returns the photos", () => {
  withLibrary((library) => {
    const a = library.addSession("A", "folder");
    const b = library.addSession("B", "folder");
    const p1 = library.addPhoto(a.id, "C:/p/1.jpg", "1.jpg");
    const p2 = library.addPhoto(a.id, "C:/p/2.jpg", "2.jpg");
    const keep = library.addPhoto(b.id, "C:/p/3.jpg", "3.jpg");
    library.addExports("batch-1", [
      { photoId: p1.id, kind: "export", templateId: null, template: body, retouch: null, raw: null },
      { photoId: keep.id, kind: "export", templateId: null, template: body, retouch: null, raw: null },
    ]);
    const removed = library.removeSession(a.id);
    assert.deepEqual(removed.map((p) => p.id), [p1.id, p2.id]);
    assert.equal(library.session(a.id), null);
    assert.equal(library.photo(p1.id), null);
    assert.equal(library.exports(a.id).length, 0);
    assert.equal(library.exports(b.id).length, 1);
    assert.equal(library.photos(b.id).length, 1);
    assert.equal(library.unfinishedExports().length, 1);
  });
});

test("photosAtPath finds photos in every session, newest session first", () => {
  withLibrary((library) => {
    const folder = library.addSession("Folder", "folder");
    const lrOld = library.addSession("Lightroom old", "lightroom");
    const lrNew = library.addSession("Lightroom new", "lightroom");
    const other = library.addSession("Other", "folder");
    const inFolder = library.addPhoto(folder.id, "C:/p/1.jpg", "1.jpg");
    const inOld = library.addPhoto(lrOld.id, "C:/p/1.jpg", "1.jpg");
    const inNew = library.addPhoto(lrNew.id, "C:/p/1.jpg", "1.jpg");
    library.addPhoto(other.id, "C:/p/2.jpg", "2.jpg");
    assert.deepEqual(library.photosAtPath("C:/p/1.jpg").map((p) => p.id), [inNew.id, inOld.id, inFolder.id]);
    library.touchSession(folder.id);
    assert.deepEqual(library.photosAtPath("C:/p/1.jpg").map((p) => p.id), [inFolder.id, inNew.id, inOld.id]);
    assert.deepEqual(library.photosAtPath("C:/p/none.jpg"), []);
  });
});

test("an export keeps its own copy of the template body", () => {
  withLibrary((library) => {
    const s = library.addSession("S", "folder");
    const p = library.addPhoto(s.id, "C:/p/1.jpg", "1.jpg");
    const saved = library.saveTemplate({ id: "t1", name: "Mine", body });
    const [item] = library.addExports("b1", [{ photoId: p.id, kind: "export", templateId: saved.id, template: saved.body, retouch: null, raw: null }]);
    library.saveTemplate({ id: "t1", name: "Mine", body: { ...body, quality: 10 } });
    library.deleteTemplate("t1");
    const got = library.export(item!.id)!;
    assert.deepEqual(got.template, body);
    assert.equal(got.templateId, "t1");
    assert.equal(got.status, "waiting");
    assert.equal(got.batchId, "b1");
    const [saveBack] = library.addExports("b2", [{ photoId: p.id, kind: "save-back", templateId: null, template: null, retouch: null, raw: null }]);
    assert.equal(saveBack!.template, null);
  });
});

test("exports are listed newest first for a session, and can be updated", () => {
  withLibrary((library) => {
    const s = library.addSession("S", "folder");
    const p = library.addPhoto(s.id, "C:/p/1.jpg", "1.jpg");
    const first = library.addExports("b1", [{ photoId: p.id, kind: "export", templateId: null, template: body, retouch: null, raw: null }])[0]!;
    const second = library.addExports("b2", [{ photoId: p.id, kind: "export", templateId: null, template: body, retouch: null, raw: null }])[0]!;
    assert.deepEqual(library.exports(s.id).map((e) => e.id), [second.id, first.id]);
    assert.deepEqual(library.exports(s.id, 1).map((e) => e.id), [second.id]);
    library.updateExport(first.id, {
      status: "done", partPath: "a.part", targetPath: "a.jpg", sha256: "ff", message: null, finishedAt: "2026-12-17T10:00:00.000Z",
    });
    const got = library.export(first.id)!;
    assert.equal(got.status, "done");
    assert.equal(got.targetPath, "a.jpg");
    assert.equal(got.finishedAt, "2026-12-17T10:00:00.000Z");
    assert.throws(() => library.updateExport(first.id, { batchId: "x" } as never), /batchId/);
  });
});

test("unfinished exports are the waiting and working ones", () => {
  withLibrary((library) => {
    const s = library.addSession("S", "folder");
    const p = library.addPhoto(s.id, "C:/p/1.jpg", "1.jpg");
    const made = library.addExports(
      "b1",
      (["a", "b", "c", "d", "e"] as const).map(() => ({ photoId: p.id, kind: "export" as const, templateId: null, template: body, retouch: null, raw: null })),
    );
    const states = ["waiting", "working", "done", "failed", "stopped"] as const;
    made.forEach((e, i) => library.updateExport(e.id, { status: states[i]! }));
    assert.deepEqual(library.unfinishedExports().map((e) => e.status), ["waiting", "working"]);
  });
});

test("own templates get a rising version and unique names", () => {
  withLibrary((library) => {
    const first = library.saveTemplate({ id: "t1", name: "Mine", body });
    assert.equal(first.version, 1);
    const edited: TemplateBody = { ...body, quality: 70 };
    const second = library.saveTemplate({ id: "t1", name: "Mine renamed", body: edited });
    assert.equal(second.version, 2);
    assert.equal(second.createdAt, first.createdAt);
    assert.deepEqual(second.body, edited);
    library.saveTemplate({ id: "t2", name: "Other", body });
    assert.deepEqual(library.templates().map((t) => t.name), ["Mine renamed", "Other"]);
    assert.throws(
      () => library.saveTemplate({ id: "t3", name: "Other", body }),
      (error) =>
        error instanceof RetouchError && error.code === "name_taken" &&
        error.message === "You already have a template with that name.",
    );
    assert.throws(
      () => library.saveTemplate({ id: "t1", name: "Other", body }),
      (error) => error instanceof RetouchError && error.code === "name_taken",
    );
    library.deleteTemplate("t2");
    assert.deepEqual(library.templates().map((t) => t.id), ["t1"]);
  });
});

/** The tables a version 2 file has: version 1 and the settings table. */
const SCHEMA_2 = "CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;";

test("schema 3 keeps every row of a version 2 file and adds export.retouch", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-library-"));
  try {
    const file = join(dir, "sessions.sqlite");
    const session = "11111111-1111-4111-8111-111111111111";
    const photo = "22222222-2222-4222-8222-222222222222";
    const raw = new DatabaseSync(file);
    raw.exec("PRAGMA journal_mode = WAL");
    raw.exec(`${SCHEMA_1}\n${SCHEMA_2}\nPRAGMA user_version = 2`);
    raw.prepare("INSERT INTO setting (key, value) VALUES ('appearance', 'dark')").run();
    raw.prepare("INSERT INTO session (id, name, kind, created_at, opened_at) VALUES (?, 'Wedding', 'folder', '2026-12-17T09:00:00.000Z', 1)")
      .run(session);
    raw.prepare("INSERT INTO photo (id, session_id, path, name, settings, status, position) VALUES (?, ?, 'C:/p/1.jpg', '1.jpg', '{\"a\":1}', 'ready', 0)")
      .run(photo, session);
    raw.prepare(
      `INSERT INTO export (id, batch_id, photo_id, kind, template_id, template_body, status, created_at)
       VALUES ('e1', 'b1', ?, 'export', 't1', ?, 'done', '2026-12-17T09:01:00.000Z'),
              ('e2', 'b1', ?, 'save-back', NULL, NULL, 'waiting', '2026-12-17T09:02:00.000Z')`,
    ).run(photo, JSON.stringify(body), photo);
    raw.close();

    const library = new Library(file);
    try {
      assert.equal(library.setting("appearance"), "dark");
      assert.deepEqual(library.photo(photo)!.settings, { a: 1 });
      const rows = library.batchExports("b1");
      assert.deepEqual(rows.map((e) => [e.id, e.status, e.retouch]), [["e1", "done", null], ["e2", "waiting", null]]);
      assert.deepEqual(rows[0]!.template, body);
    } finally {
      library.close();
    }
    const check = new DatabaseSync(file);
    try {
      const columns = (check.prepare("PRAGMA table_info(export)").all() as { name: string }[]).map((c) => c.name);
      assert.ok(columns.includes("retouch"));
      assert.equal((check.prepare("SELECT COUNT(*) AS n FROM export").get() as { n: number }).n, 2);
    } finally {
      check.close();
    }
    const fresh = join(dir, "fresh.sqlite");
    new Library(fresh).close();
    assert.deepEqual(layout(file), layout(fresh));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an export stores its own copy of the retouch settings", () => {
  withLibrary((library) => {
    const s = library.addSession("S", "folder");
    const p = library.addPhoto(s.id, "C:/p/1.jpg", "1.jpg");
    const settings = parseRetouch({ v: 1, skinTone: { on: true, amount: 80 } });
    const [on, off] = library.addExports("b1", [
      { photoId: p.id, kind: "export", templateId: null, template: body, retouch: settings, raw: null },
      { photoId: p.id, kind: "save-back", templateId: null, template: null, retouch: null, raw: null },
    ]);
    assert.deepEqual(on!.retouch, settings);
    assert.equal(off!.retouch, null);
    assert.deepEqual(library.export(on!.id)!.retouch, settings);
  });
});

test("a broken settings JSON does not stop the library reading, and its text is left alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-library-"));
  try {
    const file = join(dir, "sessions.sqlite");
    const library = new Library(file);
    const s = library.addSession("S", "folder");
    const good = library.addPhoto(s.id, "C:/p/1.jpg", "1.jpg");
    const bad = library.addPhoto(s.id, "C:/p/2.jpg", "2.jpg");
    library.close();
    const raw = new DatabaseSync(file);
    raw.prepare("UPDATE photo SET settings = ? WHERE id = ?").run("{not json", bad.id);
    raw.close();

    const again = new Library(file);
    try {
      assert.deepEqual(again.photo(bad.id)!.settings, {});
      assert.deepEqual(again.photos(s.id).map((p) => p.settings), [{}, {}]);
      assert.equal(again.photo(good.id)!.id, good.id);
      // Reading and updating other fields leaves the stored text as it was.
      again.updatePhoto(bad.id, { message: "x" });
    } finally {
      again.close();
    }
    const check = new DatabaseSync(file);
    try {
      assert.equal((check.prepare("SELECT settings FROM photo WHERE id = ?").get(bad.id) as { settings: string }).settings, "{not json");
    } finally {
      check.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a photo whose stored settings are newer is not rewritten until setRetouch is called", () => {
  withLibrary((library, file) => {
    const s = library.addSession("S", "folder");
    const p = library.addPhoto(s.id, "C:/p/1.jpg", "1.jpg");
    const newer = { v: 3, heal: { on: true, brand: "new" } };
    library.updatePhoto(p.id, { settings: { exposure: 0.5, retouch: newer } });
    const stored = () => {
      const raw = new DatabaseSync(file);
      try {
        return (raw.prepare("SELECT settings FROM photo WHERE id = ?").get(p.id) as { settings: string }).settings;
      } finally {
        raw.close();
      }
    };
    const before = stored();

    // Reading, and changing other fields, leave the text as it is; the photo reads as no tools.
    const read = readRetouch(library.photo(p.id)!.settings.retouch);
    assert.equal(read.newer, true);
    assert.deepEqual(read.settings, DEFAULT_RETOUCH);
    library.updatePhoto(p.id, { message: "x" });
    library.photos(s.id);
    assert.equal(stored(), before);

    // Saving the tools replaces only the retouch part.
    const mine = parseRetouch({ v: 1, volume: { on: true, amount: 60, framing: "portrait" } });
    assert.equal(library.setRetouch(p.id, mine), true);
    assert.deepEqual(library.photo(p.id)!.settings, { exposure: 0.5, retouch: mine });
    assert.deepEqual(readRetouch(library.photo(p.id)!.settings.retouch), { settings: mine, newer: false });
    assert.equal(library.setRetouch("00000000-0000-4000-8000-000000000000", mine), false);
  });
});

const rawSettings: RawSettings = {
  ...NOTHING_REPORTED, recipe: { ...DEFAULT_RECIPE, light: { ...DEFAULT_RECIPE.light, exposure: 0.5 } }, recipeKey: "0123456789abcdef", camera: { make: "Canon", model: "EOS R6" },
  profiles: [{ id: "neutral", name: "Neutral" }], state: "ready", message: null,
};

test("addExports stores the frozen RAW recipe and gives it back", () => {
  withLibrary((library) => {
    const s = library.addSession("S", "folder");
    const p = library.addPhoto(s.id, "C:/p/1.cr3", "1.cr3");
    const frozen = { recipe: DEFAULT_RECIPE, recipeKey: "0123456789abcdef" };
    const [on, off] = library.addExports("b1", [
      { photoId: p.id, kind: "export", templateId: null, template: body, retouch: null, raw: frozen },
      { photoId: p.id, kind: "export", templateId: null, template: body, retouch: null, raw: null },
    ]);
    assert.deepEqual(on!.raw, frozen);
    assert.equal(off!.raw, null);
    assert.deepEqual(library.export(on!.id)!.raw, frozen);
    assert.deepEqual(library.batchExports("b1").map((e) => e.raw), [frozen, null]);
  });
});

test("setRaw keeps the other settings keys", () => {
  withLibrary((library) => {
    const s = library.addSession("S", "folder");
    const p = library.addPhoto(s.id, "C:/p/1.cr3", "1.cr3");
    const retouch = parseRetouch({ v: 1, volume: { on: true, amount: 60, framing: "portrait" } });
    const skinMask = { v: 1, on: true } as never;
    assert.equal(library.setRetouch(p.id, retouch), true);
    assert.equal(library.setSkinMask(p.id, skinMask), true);
    assert.equal(library.setRaw(p.id, rawSettings), true);
    const settings = library.photo(p.id)!.settings;
    assert.deepEqual(settings.retouch, retouch);
    assert.deepEqual(settings.skinMask, skinMask);
    assert.deepEqual(settings.raw, rawSettings);
    assert.equal(library.setRaw("00000000-0000-4000-8000-000000000000", rawSettings), false);
  });
});

test("rawOf is null for other formats and parses a RAW's settings", () => {
  withLibrary((library) => {
    const s = library.addSession("S", "folder");
    const p = library.addPhoto(s.id, "C:/p/1.cr3", "1.cr3");
    library.setRaw(p.id, rawSettings);
    assert.equal(rawOf(library.photo(p.id)!), null);
    library.updatePhoto(p.id, { format: "jpeg" });
    assert.equal(rawOf(library.photo(p.id)!), null);
    library.updatePhoto(p.id, { format: "raw" });
    assert.deepEqual(rawOf(library.photo(p.id)!), rawSettings);
    library.updatePhoto(p.id, { settings: { raw: "broken" } });
    assert.equal(rawOf(library.photo(p.id)!), null);
    assert.equal(rawOf({ format: "raw", settings: {} }), null);
  });
});

const SCHEMA_3 = "ALTER TABLE export ADD COLUMN retouch TEXT;";
const SCHEMA_4 = "ALTER TABLE export ADD COLUMN raw TEXT;";

test("schema 5 opens a version 4 file: old rows are local, never started, with no attempts", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-library-"));
  try {
    const file = join(dir, "sessions.sqlite");
    const raw = new DatabaseSync(file);
    raw.exec(`${SCHEMA_1}\n${SCHEMA_2}\n${SCHEMA_3}\n${SCHEMA_4}\nPRAGMA user_version = 4`);
    raw.exec(`
      INSERT INTO session (id, name, kind, created_at, opened_at) VALUES ('s1', 'Wedding', 'folder', '2026-12-17T09:00:00.000Z', 1);
      INSERT INTO photo (id, session_id, path, name, status, position) VALUES ('p1', 's1', 'C:/p/1.jpg', '1.jpg', 'ready', 0);
      INSERT INTO export (id, batch_id, photo_id, kind, status, created_at, message)
        VALUES ('e1', 'b1', 'p1', 'save-back', 'waiting', '2026-12-17T09:01:00.000Z', NULL),
               ('e2', 'b1', 'p1', 'save-back', 'stopped', '2026-12-17T09:01:00.000Z', 'Cancelled.');`);
    raw.close();

    const library = new Library(file);
    try {
      const rows = library.batchExports("b1");
      assert.deepEqual(rows.map((e) => [e.id, e.status, e.message]), [["e1", "waiting", null], ["e2", "stopped", "Cancelled."]]);
      for (const row of rows) {
        assert.deepEqual([row.engine, row.selection, row.startedAt, row.attempts, row.remote], ["local", null, null, 0, null]);
      }
      assert.equal(library.sessionEngine("s1"), "local");
    } finally {
      library.close();
    }
    const fresh = join(dir, "fresh.sqlite");
    new Library(fresh).close();
    assert.deepEqual(layout(file), layout(fresh));
    assert.ok(layout(file).objects.some((o) => (o as { name: string }).name === "export_batch"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a version 5 library opens as version 6 with the same tables; a version 1 RAW photo and a frozen version 1 export row stay as they are", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-library-"));
  try {
    const file = join(dir, "sessions.sqlite");
    const recipe: RawRecipe = { v: 1, profile: "neutral", wb: { mode: "daylight", warmth: 20, tint: -5 }, exposure: 0.3 };
    // As app 0.8.0 stored it: nothing the engine reports since protocol 9.
    const stored = { recipe, recipeKey: "0123456789abcdef", camera: { make: "Canon", model: "Canon EOS R6" }, profiles: [{ id: "neutral", name: "Neutral" }], state: "ready", message: null };
    const frozen = { recipe, recipeKey: "0123456789abcdef" };
    const first = new Library(file);
    const p = first.addPhoto(first.addSession("S", "folder").id, "C:/p/1.cr3", "1.cr3");
    first.updatePhoto(p.id, { format: "raw" });
    first.setRaw(p.id, stored as never);
    first.addExports("b1", [{ photoId: p.id, kind: "export", templateId: null, template: body, retouch: null, raw: frozen }]);
    first.close();
    const fresh = layout(file);
    const raw = new DatabaseSync(file);
    raw.exec("PRAGMA user_version = 5"); // versions 5 and 6 have the same tables
    raw.close();

    const again = new Library(file);
    try {
      assert.deepEqual(again.photo(p.id)!.settings.raw, stored);
      assert.deepEqual(rawOf(again.photo(p.id)!), { ...stored, ...NOTHING_REPORTED });
      assert.deepEqual(again.batchExports("b1").map((row) => row.raw), [frozen]);
    } finally {
      again.close();
    }
    assert.equal(layout(file).version, 6);
    assert.deepEqual(layout(file), fresh);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a session's engine is local until another is chosen, for that session only", () => {
  withLibrary((library) => {
    const [a, b] = [library.addSession("A", "folder").id, library.addSession("B", "folder").id];
    library.setSessionEngine(a, "retouch4me");
    assert.deepEqual([library.sessionEngine(a), library.sessionEngine(b), library.sessionEngine("gone")], ["retouch4me", "local", "local"]);
  });
});

test("a setting can be cleared", () => {
  withLibrary((library) => {
    library.setSetting("exportPaused", "1");
    library.clearSetting("exportPaused");
    library.clearSetting("exportPaused");
    assert.equal(library.setting("exportPaused"), null);
  });
});

/** `count` photos in a new session. */
function photosIn(library: Library, name: string, count: number): { sessionId: string; ids: string[] } {
  const sessionId = library.addSession(name, "folder").id;
  return { sessionId, ids: Array.from({ length: count }, (_, i) => library.addPhoto(sessionId, `C:/${name}/${i}.jpg`, `${i}.jpg`).id) };
}
const queued = (photoId: string) => ({ photoId, kind: "export" as const, templateId: "t", template: body, retouch: null, raw: null });

test("batchCounts gives each batch of the session its exact counts, newest first", () => {
  withLibrary((library) => {
    const { sessionId, ids } = photosIn(library, "a", 4);
    const other = photosIn(library, "b", 1);
    library.addExports("first", ids.slice(0, 1).map(queued));
    const rows = library.addExports("second", ids.map(queued));
    library.addExports("elsewhere", other.ids.map(queued));
    library.updateExport(rows[0]!.id, { status: "done", targetPath: "C:/a/0_Web.jpg" });
    library.updateExport(rows[1]!.id, { status: "failed" });
    library.updateExport(rows[2]!.id, { status: "failed" });

    const [second, first, ...more] = library.batchCounts(sessionId);
    assert.deepEqual(more, []);
    assert.deepEqual([second!.batchId, second!.total, second!.engine, second!.createdAt], ["second", 4, "local", rows[0]!.createdAt]);
    assert.deepEqual(second!.counts, { waiting: 1, working: 0, done: 1, failed: 2, stopped: 0 });
    assert.deepEqual([second!.kind, second!.templateId, second!.hasFile], ["export", "t", true]);
    assert.deepEqual([first!.batchId, first!.total, first!.counts.waiting, first!.hasFile], ["first", 1, 1, false]);
  });
});

test("nextWaiting gives the first waiting rows, one for each photo, and none of a photo that is being exported", () => {
  withLibrary((library) => {
    const { ids } = photosIn(library, "a", 3);
    const [a1, b1, a2, c1] = library.addExports("b", [ids[0]!, ids[1]!, ids[0]!, ids[2]!].map(queued));
    const next = (limit: number) => library.nextWaiting(limit).map((row) => row.id);
    assert.deepEqual(next(10), [a1!.id, b1!.id, c1!.id]);
    assert.deepEqual(next(1), [a1!.id]);
    library.updateExport(a1!.id, { status: "working" });
    assert.deepEqual(next(10), [b1!.id, c1!.id]);
    library.updateExport(a1!.id, { status: "done" });
    assert.deepEqual(next(10), [b1!.id, a2!.id, c1!.id]);
  });
});

test("the badge of a photo comes from its newest export, never from a save back", () => {
  withLibrary((library) => {
    const { sessionId, ids } = photosIn(library, "a", 2);
    const [old] = library.addExports("b1", [queued(ids[0]!)]);
    library.updateExport(old!.id, { status: "done" });
    const [fresh] = library.addExports("b2", [queued(ids[0]!)]);
    library.updateExport(fresh!.id, { status: "failed" });
    library.addExports("b3", [{ ...queued(ids[0]!), kind: "save-back" }]);
    library.addExports("b4", [queued(ids[1]!)]);
    library.addExports("b5", [{ ...queued(ids[1]!), engine: "retouch4me" }]);
    // As maps: the photos' ids are random, and the order of the answer means nothing.
    assert.deepEqual(library.latestExports(sessionId), new Map([
      [ids[0]!, { status: "failed", engine: "local" }], [ids[1]!, { status: "waiting", engine: "retouch4me" }],
    ]));
  });
});

test("a Premium preview is scoped to its account and does not count as a photo export", () => {
  withLibrary((library) => {
    const session = library.addSession("Premium", "folder");
    const photo = library.addPhoto(session.id, "C:/p/portrait.jpg", "portrait.jpg");
    const templateId = "premium-preview-test";
    const [owner, other] = library.addExports("premium-batch", ["owner", "other"].map((account) => ({
      photoId: photo.id, kind: "export", templateId, template: body, retouch: null, raw: null,
      engine: "retouch4me", remote: { account },
    })));
    assert.equal(library.latestPremiumPreview(photo.id, templateId, "owner")?.id, owner!.id);
    assert.equal(library.latestPremiumPreview(photo.id, templateId, "other")?.id, other!.id);
    assert.equal(library.latestPremiumPreview(photo.id, templateId, "unknown"), null);
    assert.equal(library.latestPremiumPreview(photo.id, "another-selection", "owner"), null);
    assert.equal(library.latestExports(session.id).has(photo.id), false);
  });
});
