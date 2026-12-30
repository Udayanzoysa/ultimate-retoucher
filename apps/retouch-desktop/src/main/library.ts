import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";
import { CATALOGUE, type EngineId } from "../shared/catalogue.ts";
import { EXPORT_PAGE, type TemplateBody } from "../shared/contract.ts";
import { parseRaw } from "../shared/raw.ts";
import type { FrozenRaw, RawSettings } from "../shared/raw.ts";
import { rawWorkspaceOf } from "./raw-workspace.ts";
import { cloudToolsNewer, readCloudTools, type CloudTools } from "../shared/cloud-tools.ts";
import { copyTools, readRetouch, type RetouchSettings } from "../shared/retouch.ts";
import type { Resolved } from "../shared/selection.ts";
import type { SkinMaskSettings } from "../shared/skin-mask.ts";
import { RetouchError } from "./errors.ts";

export type SessionKind = "folder" | "lightroom";
export type PhotoStatus = "reading" | "ready" | "missing" | "refused";
export type ExportKind = "export" | "save-back";
export type ExportStatus = "waiting" | "working" | "done" | "failed" | "stopped";

export type SessionRow = { id: string; name: string; kind: SessionKind; createdAt: string; openedAt: number };

export type PhotoRow = {
  id: string;
  sessionId: string;
  path: string;
  name: string;
  format: string | null;
  width: number | null;
  height: number | null;
  bits: number | null;
  profile: string | null;
  sha256: string | null;
  size: number | null;
  mtimeMs: number | null;
  snapshotPath: string | null;
  savedBackSha256: string | null;
  settings: Record<string, unknown>;
  status: PhotoStatus;
  message: string | null;
  position: number;
};

export type TemplateRow = { id: string; name: string; body: TemplateBody; version: number; createdAt: string };

export type ExportRow = {
  id: string;
  /** Where it stands in the queue: a row queued later has a higher number. */
  place: number;
  batchId: string;
  photoId: string;
  kind: ExportKind;
  templateId: string | null;
  /** The template body as it was when the export was queued. */
  template: TemplateBody | null;
  /** The retouch settings as they were when the export was queued: null when no tool was on, and for older rows. */
  retouch: RetouchSettings | null;
  /** The RAW recipe and key as they were when the export was queued: null for other photos and for older rows. */
  raw: FrozenRaw | null;
  status: ExportStatus;
  partPath: string | null;
  targetPath: string | null;
  sha256: string | null;
  message: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** The engine chosen when the export was queued. It never changes. */
  engine: EngineId;
  /** The resolved selection as it was when the export was queued: null when none was stored, and for older rows. */
  selection: Resolved | null;
  /** When it last began to run: null while it waits, and for older rows. */
  startedAt: string | null;
  /** How many times it began to run. */
  attempts: number;
  /** Where a cloud export stands on the server: null for every other row. */
  remote: Record<string, unknown> | null;
};

/** One batch of a session with the counts of all its rows. */
export type BatchCounts = {
  batchId: string;
  createdAt: string;
  engine: EngineId;
  counts: Record<ExportStatus, number>;
  total: number;
  /** The kind and template of the batch's first row: every row of a batch has the same. */
  kind: ExportKind;
  templateId: string | null;
  /** Whether an export of the batch made a file. */
  hasFile: boolean;
};

/**
 * Waiting rows that can't start now: all of an engine's, or (`newWork`) only those that would start new work on the server,
 * with the rows `and`.
 */
export type Held = { engine: EngineId; newWork?: { and: string[] } };

export type NewExport = {
  photoId: string;
  kind: ExportKind;
  templateId: string | null;
  template: TemplateBody | null;
  /** The photo's retouch settings when this export was queued, only when a tool is on. */
  retouch: RetouchSettings | null;
  /** The RAW recipe and key as they were when the export was queued: null for other photos and for older rows. */
  raw: FrozenRaw | null;
  /** Kept for good: nothing changes a row's engine or selection afterwards. Left out: our own engine and no selection. */
  engine?: EngineId;
  selection?: Resolved | null;
  /** What a cloud export starts from: the price that was shown. */
  remote?: Record<string, unknown> | null;
};

/** A cancelled cloud export whose cancel the server does not know of yet, and where it stands there. Its row may be gone. */
export type PendingCancel = { id: string; remote: Record<string, unknown> };

export type PhotoChange = Partial<{
  path: string;
  name: string;
  format: string | null;
  width: number | null;
  height: number | null;
  bits: number | null;
  profile: string | null;
  sha256: string | null;
  size: number | null;
  mtimeMs: number | null;
  snapshotPath: string | null;
  savedBackSha256: string | null;
  settings: Record<string, unknown>;
  status: PhotoStatus;
  message: string | null;
}>;

export type ExportChange = Partial<{
  status: ExportStatus;
  partPath: string | null;
  targetPath: string | null;
  sha256: string | null;
  message: string | null;
  finishedAt: string | null;
  startedAt: string | null;
  attempts: number;
  remote: Record<string, unknown> | null;
}>;

const VERSION = 6;
/** The setting that has the pending cancels of removed sessions: a list of `PendingCancel`. */
const KEPT_CANCELS = "cloudCancels";
/** Of `export` rows: cancelled, and the server does not know it yet. */
const CANCEL_PENDING = "status = 'stopped' AND remote IS NOT NULL AND json_extract(remote, '$.cancel') = 'pending'";

/** Version 1 (blueprint step 1): sessions, photos, own templates and the export queue. */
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
/** Version 2 adds the app's own settings, such as Appearance. */
const SCHEMA_2 = `
CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
`;
/** Version 3 (step 3): the retouch settings an export was queued with. */
const SCHEMA_3 = `
ALTER TABLE export ADD COLUMN retouch TEXT;
`;
/** Version 4 (step 2): the RAW recipe an export was queued with. */
const SCHEMA_4 = "ALTER TABLE export ADD COLUMN raw TEXT;";
/** Version 5: the engine and selection an export was queued with, when and how often it ran, and a session's engine. */
const SCHEMA_5 = `
ALTER TABLE export ADD COLUMN engine TEXT NOT NULL DEFAULT 'local';
ALTER TABLE export ADD COLUMN selection TEXT;
ALTER TABLE export ADD COLUMN started_at TEXT;
ALTER TABLE export ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE export ADD COLUMN remote TEXT;
ALTER TABLE session ADD COLUMN engine TEXT NOT NULL DEFAULT 'local';
CREATE INDEX export_batch ON export(batch_id, status);
`;
/**
 * Version 6: RAW recipes may be version 2. No table changes: the number only stops an older app, which would take such a
 * recipe for a broken one and save its default over it. A later recipe version must raise it again.
 */
const SCHEMA_6 = "";
/** What each version adds, in order: a file of version n gets the steps from n on. */
const STEPS = [SCHEMA_1, SCHEMA_2, SCHEMA_3, SCHEMA_4, SCHEMA_5, SCHEMA_6];

/** Which change keys may be written, and the column each one writes. Nothing else ever reaches the SQL text. */
const PHOTO_COLUMNS: Record<keyof PhotoChange, string> = {
  path: "path",
  name: "name",
  format: "format",
  width: "width",
  height: "height",
  bits: "bits",
  profile: "profile",
  sha256: "sha256",
  size: "size",
  mtimeMs: "mtime_ms",
  snapshotPath: "snapshot_path",
  savedBackSha256: "saved_back_sha256",
  settings: "settings",
  status: "status",
  message: "message",
};

const EXPORT_COLUMNS: Record<keyof ExportChange, string> = {
  status: "status",
  partPath: "part_path",
  targetPath: "target_path",
  sha256: "sha256",
  message: "message",
  finishedAt: "finished_at",
  startedAt: "started_at",
  attempts: "attempts",
  remote: "remote",
};

type Raw = Record<string, SQLInputValue>;

function sessionRow(r: Raw): SessionRow {
  return {
    id: r.id as string,
    name: r.name as string,
    kind: r.kind as SessionKind,
    createdAt: r.created_at as string,
    openedAt: r.opened_at as number,
  };
}

/** A photo's settings text as an object. Text that is broken gives {}, and is not rewritten until something saves. */
function looseSettings(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function photoRow(r: Raw): PhotoRow {
  return {
    id: r.id as string,
    sessionId: r.session_id as string,
    path: r.path as string,
    name: r.name as string,
    format: r.format as string | null,
    width: r.width as number | null,
    height: r.height as number | null,
    bits: r.bits as number | null,
    profile: r.profile as string | null,
    sha256: r.sha256 as string | null,
    size: r.size as number | null,
    mtimeMs: r.mtime_ms as number | null,
    snapshotPath: r.snapshot_path as string | null,
    savedBackSha256: r.saved_back_sha256 as string | null,
    settings: looseSettings(r.settings as string),
    status: r.status as PhotoStatus,
    message: r.message as string | null,
    position: r.position as number,
  };
}

function templateRow(r: Raw): TemplateRow {
  return {
    id: r.id as string,
    name: r.name as string,
    body: JSON.parse(r.body as string) as TemplateBody,
    version: r.version as number,
    createdAt: r.created_at as string,
  };
}

const remoteOf = (r: Raw) => (typeof r.remote === "string" ? (JSON.parse(r.remote) as Record<string, unknown>) : null);

function exportRow(r: Raw): ExportRow {
  return {
    id: r.id as string,
    place: r.place as number,
    batchId: r.batch_id as string,
    photoId: r.photo_id as string,
    kind: r.kind as ExportKind,
    templateId: r.template_id as string | null,
    template: r.template_body === null ? null : (JSON.parse(r.template_body as string) as TemplateBody),
    retouch: typeof r.retouch === "string" ? (JSON.parse(r.retouch) as RetouchSettings) : null,
    raw: typeof r.raw === "string" ? (JSON.parse(r.raw) as FrozenRaw) : null,
    status: r.status as ExportStatus,
    partPath: r.part_path as string | null,
    targetPath: r.target_path as string | null,
    sha256: r.sha256 as string | null,
    message: r.message as string | null,
    createdAt: r.created_at as string,
    finishedAt: r.finished_at as string | null,
    engine: r.engine as EngineId,
    selection: typeof r.selection === "string" ? (JSON.parse(r.selection) as Resolved) : null,
    startedAt: r.started_at as string | null,
    attempts: r.attempts as number,
    remote: remoteOf(r),
  };
}

/** `sessions.sqlite`: sessions, photos, the customer's own export templates, the export queue and the app's settings. */
export class Library {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec("PRAGMA foreign_keys = ON");
      const { user_version: version } = this.db.prepare("PRAGMA user_version").get() as { user_version: number };
      if (version > VERSION) {
        throw new RetouchError("newer", "This library was made by a newer version of Ultimate Retoucher.");
      }
      this.db.exec("PRAGMA journal_mode = WAL");
      // A new file gets every step, an older one the steps it lacks: in one transaction, so it is never half upgraded.
      if (version < VERSION) {
        this.transaction(() => this.db.exec(`${STEPS.slice(version).join("")}\nPRAGMA user_version = ${VERSION}`));
      }
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }

  private all(sql: string, ...params: SQLInputValue[]): Raw[] {
    return this.db.prepare(sql).all(...params) as Raw[];
  }

  private one(sql: string, ...params: SQLInputValue[]): Raw | null {
    return (this.db.prepare(sql).get(...params) as Raw | undefined) ?? null;
  }

  private transaction<T>(run: () => T): T {
    this.db.exec("BEGIN");
    try {
      const value = run();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  // Settings

  /** The value saved under `key`, or null when nothing is saved. */
  setting(key: string): string | null {
    const r = this.one("SELECT value FROM setting WHERE key = ?", key);
    return r && (r.value as string);
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare("INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
      .run(key, value);
  }

  clearSetting(key: string): void {
    this.db.prepare("DELETE FROM setting WHERE key = ?").run(key);
  }

  // Sessions

  /** A new session is always the newest opened, even when the clock has not moved since the last one. */
  addSession(name: string, kind: SessionKind): SessionRow {
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO session (id, name, kind, created_at, opened_at)
         VALUES (?, ?, ?, ?, MAX(?, (SELECT COALESCE(MAX(opened_at), 0) + 1 FROM session)))`,
      )
      .run(id, name, kind, new Date().toISOString(), Date.now());
    return sessionRow(this.one("SELECT * FROM session WHERE id = ?", id)!);
  }

  /** Most recently opened first. Sessions opened in the same millisecond keep the later one first. */
  sessions(): (SessionRow & { photoCount: number })[] {
    return this.all(
      `SELECT s.*, (SELECT COUNT(*) FROM photo p WHERE p.session_id = s.id) AS photo_count
         FROM session s ORDER BY s.opened_at DESC, s.rowid DESC`,
    ).map((r) => ({ ...sessionRow(r), photoCount: r.photo_count as number }));
  }

  session(id: string): SessionRow | null {
    const r = this.one("SELECT * FROM session WHERE id = ?", id);
    return r && sessionRow(r);
  }

  /**
   * Marks a session as opened now. It ends above every other session even when the clock stands still, and a
   * session that is already newest does not move further up.
   */
  touchSession(id: string): void {
    this.db
      .prepare(
        `UPDATE session SET opened_at =
           MAX(opened_at, ?, (SELECT COALESCE(MAX(opened_at), 0) + 1 FROM session WHERE id <> ?))
         WHERE id = ?`,
      )
      .run(Date.now(), id, id);
  }

  renameSession(id: string, name: string): void {
    this.db.prepare("UPDATE session SET name = ? WHERE id = ?").run(name, id);
  }

  /** The engine chosen for this session; `local` until another is chosen. */
  sessionEngine(sessionId: string): EngineId {
    const r = this.one("SELECT engine FROM session WHERE id = ?", sessionId);
    return r ? (r.engine as EngineId) : "local";
  }

  setSessionEngine(sessionId: string, engine: EngineId): void {
    this.db.prepare("UPDATE session SET engine = ? WHERE id = ?").run(engine, sessionId);
  }

  /** Removes the session with its photos and exports. Returns the photos that were removed. */
  removeSession(id: string): PhotoRow[] {
    return this.transaction(() => {
      const photos = this.photos(id);
      const cancels = this.all(`SELECT id, remote FROM export WHERE ${CANCEL_PENDING} AND photo_id IN (SELECT id FROM photo WHERE session_id = ?) ORDER BY rowid`, id);
      if (cancels.length > 0) this.keepCancels([...this.keptCancels(), ...cancels.map((r) => ({ id: r.id as string, remote: remoteOf(r)! }))]);
      this.db.prepare("DELETE FROM session WHERE id = ?").run(id);
      return photos;
    });
  }

  // Photos

  addPhoto(sessionId: string, path: string, name: string): PhotoRow {
    return this.transaction(() => {
      const existing = this.one("SELECT * FROM photo WHERE session_id = ? AND path = ?", sessionId, path);
      if (existing) return photoRow(existing);
      const id = randomUUID();
      this.db
        .prepare(
          `INSERT INTO photo (id, session_id, path, name, status, position)
           VALUES (?, ?, ?, ?, 'reading', (SELECT COALESCE(MAX(position) + 1, 0) FROM photo WHERE session_id = ?))`,
        )
        .run(id, sessionId, path, name, sessionId);
      return photoRow(this.one("SELECT * FROM photo WHERE id = ?", id)!);
    });
  }

  updatePhoto(id: string, change: PhotoChange): void {
    const sets: string[] = [];
    const values: SQLInputValue[] = [];
    for (const [key, value] of Object.entries(change)) {
      const column = Object.hasOwn(PHOTO_COLUMNS, key) ? PHOTO_COLUMNS[key as keyof PhotoChange] : undefined;
      if (!column) throw new Error(`Cannot change photo field "${key}".`);
      if (value === undefined) continue;
      sets.push(`${column} = ?`);
      values.push(key === "settings" ? JSON.stringify(value) : (value as SQLInputValue));
    }
    if (sets.length === 0) return;
    if (typeof change.path === "string") {
      const clash = this.one(
        "SELECT 1 FROM photo WHERE path = ? AND id <> ? AND session_id = (SELECT session_id FROM photo WHERE id = ?)",
        change.path, id, id,
      );
      if (clash) throw new RetouchError("already_added", "That file is already in this session.");
    }
    this.db.prepare(`UPDATE photo SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
  }

  /**
   * Saves the photo's retouch settings under `settings.retouch`, keeping its other settings. False when there is no
   * such photo. Settings that are broken or newer stay as they are until here (`applySelection` leaves newer ones alone).
   */
  setRetouch(id: string, retouch: RetouchSettings): boolean {
    const photo = this.photo(id);
    if (!photo) return false;
    this.updatePhoto(id, { settings: { ...photo.settings, retouch } });
    return true;
  }

  /** Saves the photo's cloud tools under `settings.cloudTools`, keeping its other settings. False when there is no such photo. */
  setCloudTools(id: string, value: CloudTools): boolean {
    const photo = this.photo(id);
    if (!photo) return false;
    this.updatePhoto(id, { settings: { ...photo.settings, cloudTools: value } });
    return true;
  }

  /**
   * Gives the tools of one photo (ticks and values, the cloud tools too) to others, which keep their own hand spots,
   * marks and mask (`copyTools`). Photos that can't take them (`takesTools`) are skipped. Returns how many were
   * written. One transaction: an id that names no photo throws, and then nothing is changed.
   */
  applySelection(fromPhotoId: string, toPhotoIds: string[]): number {
    const find = (id: string): PhotoRow => {
      const photo = this.photo(id);
      if (!photo) throw new RetouchError("invalid", "That request isn’t valid.");
      return photo;
    };
    return this.transaction(() => {
      const source = find(fromPhotoId).settings;
      const from = readRetouch(source.retouch).settings;
      const cloudTools = readCloudTools(source.cloudTools);
      let written = 0;
      for (const id of toPhotoIds) {
        const photo = find(id);
        if (id === fromPhotoId || !takesTools(photo)) continue;
        const retouch = copyTools(from, readRetouch(photo.settings.retouch).settings);
        this.updatePhoto(id, { settings: { ...photo.settings, retouch, cloudTools } });
        written += 1;
      }
      return written;
    });
  }

  /** Saves the photo's Skin Mask settings under `settings.skinMask`, keeping its other settings. False when there is no such photo. */
  setSkinMask(id: string, value: SkinMaskSettings): boolean {
    const photo = this.photo(id);
    if (!photo) return false;
    this.updatePhoto(id, { settings: { ...photo.settings, skinMask: value } });
    return true;
  }

  /** Saves the photo's Camera RAW settings under `settings.raw`, keeping its other settings. False when there is no such photo. */
  setRaw(id: string, value: RawSettings): boolean {
    const photo = this.photo(id);
    if (!photo) return false;
    this.updatePhoto(id, { settings: { ...photo.settings, raw: value } });
    return true;
  }

  photo(id: string): PhotoRow | null {
    const r = this.one("SELECT * FROM photo WHERE id = ?", id);
    return r && photoRow(r);
  }

  photos(sessionId: string): PhotoRow[] {
    return this.all("SELECT * FROM photo WHERE session_id = ? ORDER BY position", sessionId).map(photoRow);
  }

  /** The photos at this path in every session, of either kind, newest session first. */
  photosAtPath(path: string): PhotoRow[] {
    return this.all(
      `SELECT p.* FROM photo p JOIN session s ON s.id = p.session_id
        WHERE p.path = ? ORDER BY s.opened_at DESC, s.created_at DESC, s.rowid DESC, p.position`,
      path,
    ).map(photoRow);
  }

  // Templates

  templates(): TemplateRow[] {
    return this.all("SELECT * FROM template ORDER BY rowid").map(templateRow);
  }

  /** Does not check the body: the caller does that first. A new template is version 1, each later save adds 1. */
  saveTemplate(input: { id: string; name: string; body: TemplateBody }): TemplateRow {
    return this.transaction(() => {
      const clash = this.one("SELECT id FROM template WHERE name = ? AND id <> ?", input.name, input.id);
      if (clash) throw new RetouchError("name_taken", "You already have a template with that name.");
      const body = JSON.stringify(input.body);
      const existing = this.one("SELECT id FROM template WHERE id = ?", input.id);
      if (existing) {
        this.db
          .prepare("UPDATE template SET name = ?, body = ?, version = version + 1 WHERE id = ?")
          .run(input.name, body, input.id);
      } else {
        this.db
          .prepare("INSERT INTO template (id, name, body, version, created_at) VALUES (?, ?, ?, 1, ?)")
          .run(input.id, input.name, body, new Date().toISOString());
      }
      return templateRow(this.one("SELECT * FROM template WHERE id = ?", input.id)!);
    });
  }

  deleteTemplate(id: string): void {
    this.db.prepare("DELETE FROM template WHERE id = ?").run(id);
  }

  // Exports

  addExports(batchId: string, items: NewExport[]): ExportRow[] {
    return this.transaction(() => {
      const createdAt = new Date().toISOString();
      const insert = this.db.prepare(
        `INSERT INTO export (id, batch_id, photo_id, kind, template_id, template_body, retouch, raw, engine, selection, remote, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?)`,
      );
      return items.map((item) => {
        const id = randomUUID();
        insert.run(
          id, batchId, item.photoId, item.kind, item.templateId, item.template === null ? null : JSON.stringify(item.template),
          item.retouch === null ? null : JSON.stringify(item.retouch), item.raw === null ? null : JSON.stringify(item.raw),
          item.engine ?? "local", item.selection ? JSON.stringify(item.selection) : null, item.remote ? JSON.stringify(item.remote) : null, createdAt,
        );
        return exportRow(this.one("SELECT rowid AS place, * FROM export WHERE id = ?", id)!);
      });
    });
  }

  updateExport(id: string, change: ExportChange): void {
    const sets: string[] = [];
    const values: SQLInputValue[] = [];
    for (const [key, value] of Object.entries(change)) {
      const column = Object.hasOwn(EXPORT_COLUMNS, key) ? EXPORT_COLUMNS[key as keyof ExportChange] : undefined;
      if (!column) throw new Error(`Cannot change export field "${key}".`);
      if (value === undefined) continue;
      sets.push(`${column} = ?`);
      values.push(typeof value === "object" && value !== null ? JSON.stringify(value) : value);
    }
    if (sets.length === 0) return;
    this.db.prepare(`UPDATE export SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
  }

  export(id: string): ExportRow | null {
    const r = this.one("SELECT rowid AS place, * FROM export WHERE id = ?", id);
    return r && exportRow(r);
  }

  /** The exports of this session's photos, newest first. */
  exports(sessionId: string, limit = 500): ExportRow[] {
    return this.all(
      `SELECT e.rowid AS place, e.* FROM export e JOIN photo p ON p.id = e.photo_id
        WHERE p.session_id = ? ORDER BY e.created_at DESC, e.rowid DESC LIMIT ?`,
      sessionId,
      limit,
    ).map(exportRow);
  }

  /** Those of these exports that are of this session's photos, in the order they were queued. */
  exportsOf(sessionId: string, ids: string[]): ExportRow[] {
    return this.all(
      `SELECT e.rowid AS place, e.* FROM export e JOIN photo p ON p.id = e.photo_id
        WHERE e.id IN (SELECT value FROM json_each(?)) AND p.session_id = ? ORDER BY e.rowid`,
      JSON.stringify(ids),
      sessionId,
    ).map(exportRow);
  }

  /** The photo's Save back that finished last, or null when none has. */
  lastSaveBack(photoId: string): ExportRow | null {
    const r = this.one(
      "SELECT rowid AS place, * FROM export WHERE photo_id = ? AND kind = 'save-back' AND status = 'done' ORDER BY finished_at DESC, rowid DESC LIMIT 1",
      photoId,
    );
    return r && exportRow(r);
  }

  /** The items queued together in one batch, in the order they were queued. */
  batchExports(batchId: string): ExportRow[] {
    return this.all("SELECT rowid AS place, * FROM export WHERE batch_id = ? ORDER BY rowid", batchId).map(exportRow);
  }

  /** The ids of the batch's items, in the order they were queued. */
  batchIds(batchId: string): string[] {
    return this.all("SELECT id FROM export WHERE batch_id = ? ORDER BY rowid", batchId).map((r) => r.id as string);
  }

  /** The session's batches with the counts of all their rows, newest first. */
  batchCounts(sessionId: string): BatchCounts[] {
    // With a single MIN, SQLite takes the other plain columns from that row: the batch's first.
    return this.all(
      `SELECT e.batch_id, MIN(e.rowid) AS first, e.created_at, e.engine, e.kind, e.template_id, COUNT(*) AS total,
              SUM(e.status = 'waiting') AS waiting, SUM(e.status = 'working') AS working, SUM(e.status = 'done') AS done,
              SUM(e.status = 'failed') AS failed, SUM(e.status = 'stopped') AS stopped,
              SUM(e.kind = 'export' AND e.status = 'done' AND e.target_path IS NOT NULL) AS files
         FROM export e JOIN photo p ON p.id = e.photo_id
        WHERE p.session_id = ? GROUP BY e.batch_id ORDER BY e.created_at DESC, first DESC`,
      sessionId,
    ).map((r) => ({
      batchId: r.batch_id as string,
      createdAt: r.created_at as string,
      engine: r.engine as EngineId,
      counts: {
        waiting: r.waiting as number, working: r.working as number, done: r.done as number, failed: r.failed as number, stopped: r.stopped as number,
      },
      total: r.total as number,
      kind: r.kind as ExportKind,
      templateId: r.template_id as string | null,
      hasFile: (r.files as number) > 0,
    }));
  }

  /** Rows of one batch, in the order they were queued: `limit` of them (at most 200) from `offset`, with this status when one is given. */
  exportsPage(batchId: string, offset: number, limit: number, status?: ExportStatus): ExportRow[] {
    return this.all(
      `SELECT rowid AS place, * FROM export WHERE batch_id = ?${status === undefined ? "" : " AND status = ?"} ORDER BY rowid LIMIT ? OFFSET ?`,
      batchId, ...(status === undefined ? [] : [status]), Math.max(0, Math.min(limit, EXPORT_PAGE)), Math.max(0, offset),
    ).map(exportRow);
  }

  /**
   * The rows to run next, in the order they were queued, of one engine or of both. A photo has one row at a time: none
   * while another of its rows is working, and only the first of those that wait, whichever their engines. Waiting rows
   * that are `held` are left out, and hold no other row up.
   */
  nextWaiting(limit: number, engine?: EngineId, held?: Held): ExportRow[] {
    // As `mayHaveJob`: from the step `submit` on the server has a job of the row, or may have one.
    const isHeld = (row: string) => !held ? "0" : !held.newWork ? `${row}.engine = ?`
      : `(${row}.engine = ? AND (${row}.id IN (SELECT value FROM json_each(?))
          OR (json_extract(${row}.remote, '$.jobId') IS NULL AND json_extract(${row}.remote, '$.step') IS NOT 'submit')))`;
    const ofHeld = !held ? [] : !held.newWork ? [held.engine] : [held.engine, JSON.stringify(held.newWork.and)];
    return this.all(
      `SELECT e.rowid AS place, e.* FROM export e
        WHERE e.rowid IN (SELECT rowid FROM export INDEXED BY export_batch WHERE status = 'waiting')${engine === undefined ? "" : " AND e.engine = ?"} AND NOT ${isHeld("e")}
          AND NOT EXISTS (SELECT 1 FROM export o WHERE o.photo_id = e.photo_id
                AND (o.status = 'working' OR (o.status = 'waiting' AND o.rowid < e.rowid AND NOT ${isHeld("o")})))
        ORDER BY e.rowid LIMIT ?`,
      ...(engine === undefined ? [] : [engine]), ...ofHeld, ...ofHeld, limit,
    ).map(exportRow);
  }

  /** Whether an item of the batch is waiting or working. */
  batchUnfinished(batchId: string): boolean {
    return this.one("SELECT 1 FROM export WHERE batch_id = ? AND status IN ('waiting','working') LIMIT 1", batchId) !== null;
  }

  /** The batch's failed and stopped items, in the order they were queued. */
  batchToRetry(batchId: string): ExportRow[] {
    return this.all("SELECT rowid AS place, * FROM export WHERE batch_id = ? AND status IN ('failed','stopped') ORDER BY rowid", batchId).map(exportRow);
  }

  /**
   * Makes failed and stopped items wait again, in one transaction, and forgets what their last run left on the row but
   * for `attempts` and `remote`. A row with a job on the server is marked as tried again (`remote.retry`), but not with
   * `sameJob`: then a job that has failed meanwhile is not replaced by a new one. None is any longer to be cancelled
   * there. Returns the ids that changed: an item that is not failed or stopped any more is left alone.
   */
  requeueExports(ids: string[], sameJob = false): string[] {
    return this.transaction(() => {
      const update = this.db.prepare(
        `UPDATE export SET status = 'waiting', message = NULL, part_path = NULL, target_path = NULL, sha256 = NULL,
                started_at = NULL, finished_at = NULL,
                remote = CASE WHEN ? OR json_extract(remote, '$.jobId') IS NULL THEN json_remove(remote, '$.cancel', '$.retry')
                  ELSE json_set(json_remove(remote, '$.cancel'), '$.retry', json('true')) END
          WHERE id = ? AND status IN ('failed','stopped')`,
      );
      return ids.filter((id) => Number(update.run(sameJob ? 1 : 0, id).changes) > 0);
    });
  }

  /** Stops every waiting item of a batch or of a session. Returns the items' ids, their batches and where they stand on the server. */
  stopWaiting(
    of: { batchId: string } | { sessionId: string }, message: string, finishedAt: string,
  ): (Pick<ExportRow, "id" | "batchId" | "remote">)[] {
    const where = "batchId" in of ? "batch_id = ?" : "photo_id IN (SELECT id FROM photo WHERE session_id = ?)";
    return this.all(
      `UPDATE export SET status = 'stopped', message = ?, finished_at = ? WHERE status = 'waiting' AND ${where} RETURNING id, batch_id, remote`,
      message, finishedAt, "batchId" in of ? of.batchId : of.sessionId,
    ).map((r) => ({ id: r.id as string, batchId: r.batch_id as string, remote: remoteOf(r) }));
  }

  /** The cancelled items whose cancel the server does not know of yet, those of removed sessions too. */
  pendingCancels(): PendingCancel[] {
    const rows = this.all(`SELECT id, remote FROM export WHERE ${CANCEL_PENDING} ORDER BY rowid`);
    return [...this.keptCancels(), ...rows.map((r) => ({ id: r.id as string, remote: remoteOf(r)! }))];
  }

  private keptCancels(): PendingCancel[] {
    return JSON.parse(this.setting(KEPT_CANCELS) ?? "[]") as PendingCancel[];
  }

  private keepCancels(cancels: PendingCancel[]): void {
    if (cancels.length === 0) this.clearSetting(KEPT_CANCELS);
    else this.setSetting(KEPT_CANCELS, JSON.stringify(cancels));
  }

  /** Writes where a pending cancel of a removed session stands, or forgets it (null). Nothing happens when there is none of this id. */
  updateKeptCancel(id: string, remote: Record<string, unknown> | null): void {
    this.transaction(() => {
      const cancels = this.keptCancels();
      if (!cancels.some((cancel) => cancel.id === id)) return;
      this.keepCancels(cancels.flatMap((cancel) => (cancel.id !== id ? [cancel] : remote === null ? [] : [{ id, remote: { ...cancel.remote, ...remote } }])));
    });
  }

  /** Fails the batch's waiting cloud items that have sent the server nothing it keeps: no quote, photo or job. Returns their ids. */
  failUnsent(batchId: string, message: string, finishedAt: string): string[] {
    return this.all(
      `UPDATE export SET status = 'failed', message = ?, finished_at = ?
        WHERE batch_id = ? AND status = 'waiting' AND engine <> 'local'
          AND COALESCE(json_extract(remote, '$.quoteId'), json_extract(remote, '$.imageId'), json_extract(remote, '$.jobId')) IS NULL RETURNING id`,
      message, finishedAt, batchId,
    ).map((r) => r.id as string);
  }

  /** The status and engine of each photo's newest export, by photo id. Save backs don't count. */
  latestExports(sessionId: string): Map<string, Pick<ExportRow, "status" | "engine">> {
    return new Map(this.all(
      `SELECT e.photo_id, e.status, e.engine, MAX(e.rowid) FROM export e JOIN photo p ON p.id = e.photo_id
        WHERE p.session_id = ? AND e.kind = 'export' AND COALESCE(e.template_id, '') NOT GLOB 'premium-preview-*' GROUP BY e.photo_id`,
      sessionId,
    ).map((r) => [r.photo_id as string, { status: r.status as ExportStatus, engine: r.engine as EngineId }]));
  }

  latestPremiumPreview(photoId: string, templateId: string, accountId: string): ExportRow | null {
    const row = this.one(
      `SELECT rowid AS place, * FROM export WHERE photo_id = ? AND template_id = ? AND engine = 'retouch4me'
        AND json_extract(remote, '$.account') = ? ORDER BY rowid DESC LIMIT 1`,
      photoId, templateId, accountId,
    );
    return row ? exportRow(row) : null;
  }

  /** The retouch settings of every export row of this photo (queued, working, done or failed), as stored. */
  photoExportRetouch(photoId: string): unknown[] {
    return this.all("SELECT retouch FROM export WHERE photo_id = ? AND retouch IS NOT NULL", photoId).map((r) => JSON.parse(r.retouch as string) as unknown);
  }

  /** Waiting or working, in the order they were queued. */
  unfinishedExports(): ExportRow[] {
    return this.all("SELECT rowid AS place, * FROM export WHERE status IN ('waiting','working') ORDER BY rowid").map(exportRow);
  }

  /** Working, in the order they were queued. */
  workingExports(): ExportRow[] {
    return this.all(
      `SELECT rowid AS place, * FROM export
        WHERE rowid IN (SELECT rowid FROM export INDEXED BY export_batch WHERE status = 'working') ORDER BY rowid`,
    ).map(exportRow);
  }

  /** How many items wait or work, in every session. */
  unfinishedCount(): number {
    return this.one("SELECT COUNT(*) AS n FROM export WHERE status IN ('waiting','working')")!.n as number;
  }

  /** The engines of the items that wait or work, in every session, our own first. */
  unfinishedEngines(): EngineId[] {
    const engines = new Set(this.all("SELECT DISTINCT engine FROM export WHERE status IN ('waiting','working')").map((r) => r.engine as EngineId));
    return CATALOGUE.engines.map(({ id }) => id).filter((id) => engines.has(id));
  }

  /**
   * This account's items for Retouch4me Cloud: how many wait or work, and of those that wait how many will still be sent,
   * with their price. That is the most they can cost: one that is tried again is counted, and may have been charged before.
   */
  cloudLeft(account: string): { unfinished: number; toSend: number; credits: number } {
    const { unfinished, sent, credits } = this.one(
      `SELECT COUNT(*) AS unfinished, COALESCE(SUM(sent), 0) AS sent, COALESCE(SUM(CASE WHEN sent THEN price END), 0) AS credits FROM (
         SELECT json_extract(remote, '$.unitCredits') AS price,
                status = 'waiting' AND json_array_length(selection, '$.tools') > 0
                  AND (json_extract(remote, '$.jobId') IS NULL OR json_extract(remote, '$.retry') IS NOT NULL) AS sent
           FROM export WHERE rowid IN (SELECT rowid FROM export INDEXED BY export_batch WHERE status IN ('waiting','working'))
            AND engine <> 'local' AND json_extract(remote, '$.account') = ?)`,
      account,
    )!;
    return { unfinished: unfinished as number, toSend: sent as number, credits: credits as number };
  }

  /** Every item that still names a part file, whatever its status, in the order they were queued. */
  exportsWithPart(): ExportRow[] {
    return this.all("SELECT rowid AS place, * FROM export WHERE part_path IS NOT NULL ORDER BY rowid").map(exportRow);
  }
}

/**
 * Whether another photo's tools can be applied to this one: it is ready, and its own settings were not written by a
 * newer version of the app (they would be lost, spots and marks included).
 */
export function takesTools(photo: Pick<PhotoRow, "status" | "format" | "settings">): boolean {
  return photo.status === "ready" && !rawWorkspaceOf(photo)?.editing && !newerTools(photo);
}

/** Whether a newer version of the app wrote the photo's tools, on either side: here they read as off. */
export function newerTools({ settings }: Pick<PhotoRow, "settings">): boolean {
  return readRetouch(settings.retouch).newer || cloudToolsNewer(settings.cloudTools);
}

/** A RAW photo's Camera RAW settings, or null for any other format and for settings that are not an object. */
export function rawOf(photo: Pick<PhotoRow, "format" | "settings">): RawSettings | null {
  return photo.format === "raw" ? parseRaw(photo.settings.raw) : null;
}
