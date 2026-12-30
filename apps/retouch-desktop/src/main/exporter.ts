import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { Template, TemplateBody } from "../shared/contract.ts";
import type { CloudClient, Sleep } from "./cloud/cloud-client.ts";
import { accountOf } from "./cloud/cloud-export.ts";
import { CloudRows } from "./cloud/cloud-rows.ts";
import type { DevelopResult, EngineLike, ExportResult } from "./engine.ts";
import { ChangeLog } from "./export-changes.ts";
import { workersFrom, type EnginePool, type PoolEngine } from "./engine-pool.ts";
import { RetouchError } from "./errors.ts";
import { invalidRequest } from "./ipc-args.ts";
import { sha256Of } from "./importer.ts";
import { spendKeys, type ExportKind } from "./licence/licence.ts";
import type { SpendEntry } from "./licence/licence-store.ts";
import { NEEDS_SIGN_IN } from "./licence/words.ts";
import { rawOf, type ExportChange, type ExportRow, type Held, type Library, type NewExport, type PhotoRow } from "./library.ts";
import { appliedRawForExport, rawWorkspaceOf } from "./raw-workspace.ts";
import { recordFits, WORKING_COPY } from "./sources.ts";
import { checkTemplate, estimateBytes, outputName } from "./templates.ts";
import { isUrxmPartOf, urxmPartFor, wrapTiff } from "./urxm-export.ts";
import { urxmKey } from "./urxm-key.ts";
import { openUrxmPhoto } from "./urxm-open.ts";
import { UrxmError } from "./urxm.ts";
import type { EngineId } from "../shared/catalogue.ts";
import { readCloudTools } from "../shared/cloud-tools.ts";
import { parseRecipe, RAW_WORDS, sameRecipe, type FrozenRaw } from "../shared/raw.ts";
import { anyOn, readRetouch, TOOL_ORDER, type RetouchSettings } from "../shared/retouch.ts";
import { leftOutOf, resolveSelection, type LeftOutCount, type Resolved } from "../shared/selection.ts";

const NO_FREE_NAME = "There’s no free name for this file in that folder.";
/** The importer's message for a photo whose file is gone. */
const MISSING = "The original isn’t where it was. Use Find… to show where it is now.";
const NOT_LIGHTROOM = "Save back works only for photos sent from Lightroom.";
/** The engine's message (export.py SAVE_BACK_ONLY). */
const SAVE_BACK_ONLY = "Save back works with TIFF and PSD files from Lightroom.";
const SAVE_BACK_OURS = "Save back works only with Ultimate Retoucher processing. Choose it under Processing first.";
const EXPORT_PAUSED = "Export paused";
const ENGINES_KEEP_STOPPING = "The retouch engine keeps stopping. The export is paused. Press Resume to try again.";
/** How long the queue waits, in ms, before it tries by itself again when rows are left and it could start none. */
const GO_ON_AFTER = 5000;
const LIGHTROOM_GONE = "Lightroom’s copy isn’t there anymore. Export the photo instead.";
const LIGHTROOM_CHANGED = "Lightroom’s copy changed after it was sent here. Send it again with Edit In.";
const CANCELLED = "Cancelled.";
const STUCK = "The leftover file of this export couldn’t be deleted yet, so it can’t be tried again. Check that its folder is there and not in use, then try again.";
const FINISHED = "Export finished";
const MORE_THAN_10 = "More than 10 photos: the folder is shown instead of opening them in Photoshop.";
const NO_PHOTOSHOP = "Photoshop isn’t installed on this computer. Your exported photos are saved.";
/** Same words as `toResult` uses for a failure that has no message of its own. */
const GENERIC = "Something went wrong. Please try again.";
const MOST_FOR_PHOTOSHOP = 10;
const LAST_NUMBER = 9999;
/** An item's last write to its row that fails (a full disk, a locked database) is made again after these waits, in ms. */
const WRITE_AGAIN = [50, 250];
/** Library settings: "1" while the queue is paused, and how many engines export at once. */
const PAUSED = "exportPaused";
const WORKERS = "exportWorkers";
/** The app version a .urxm file names when the exporter was not given one. */
const UNKNOWN_VERSION = "unknown";
/** A retouched export is paid per photo, by its fingerprint: one without it is never exported with the tools. */
const NO_FINGERPRINT = "This photo has no fingerprint.";

const folderName = (folder: string) => basename(folder) || folder;
const noSpace = (folder: string) => `There isn’t enough free space in “${folderName(folder)}”.`;
const folderGone = (folder: string) => `The folder “${folderName(folder)}” isn’t there anymore.`;

/** What became of an item's part files: all deleted, one could not be deleted, or they may be in a folder that is not there. */
type PartsLeft = "gone" | "left" | { away: string };

/** `.<name>.<uuid>.part`: the only kind of file the exporter ever deletes. */
const PART_NAME = /^\..+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.part$/;
/** Errors of `link` on drives without hard links (FAT32 and exFAT, some network shares). */
const NO_HARD_LINKS = new Set(["EPERM", "ENOTSUP", "EXDEV", "EISDIR"]);

const errorCode = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const isGone = (error: unknown) => errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR";
const now = () => new Date().toISOString();
/** One key for every spelling of a path that may be the same file: Windows and macOS ignore case in names. */
const nameKey = (path: string) => resolve(path).normalize("NFC").toLowerCase();

/**
 * The recipe and key a new item of a RAW photo keeps, so a later change of the recipe never reaches it; null for other
 * photos. The key only when the photo is developed: while a new recipe develops the stored key is still the old one's,
 * so no key is kept and the item develops the recipe itself. Null too for a recipe this version can't read: the item then
 * fails with the reason, unless the customer has chosen Reset all by the time it runs.
 */
function frozenRawOf(photo: PhotoRow): FrozenRaw | null {
  return appliedRawForExport(photo, rawOf(photo));
}

/** What will run on this engine for the photo as it is now. Settings that are broken or newer count as no tools. */
export function selectionOf(photo: PhotoRow, engine: EngineId): Resolved {
  return resolveSelection(readRetouch(photo.settings.retouch).settings, readCloudTools(photo.settings.cloudTools), engine);
}

/**
 * Whether the working copy in `folder` (or `file`, a link to it or a copy of it) is the one for `recipeKey`, whole: the
 * folder's record has the key, the TIFF's length and its modified time. A link has the same time; a copy (`timed` false)
 * need not keep it.
 */
async function workingCopyIs(folder: string, recipeKey: string, file = join(folder, WORKING_COPY), timed = true): Promise<boolean> {
  try {
    const tif = await fs.stat(file, { bigint: true });
    const record: unknown = JSON.parse(await fs.readFile(join(folder, "developed.json"), "utf8"));
    return tif.isFile() && recordFits(record, recipeKey, tif.size, timed ? tif.mtimeNs : null);
  } catch {
    return false;
  }
}

/** Whether anything is at `path`. When it cannot be told (no access), it counts as there, so it is never written over. */
export async function onDisk(path: string): Promise<boolean> {
  try {
    await fs.lstat(path);
    return true;
  } catch (error) {
    return !isGone(error);
  }
}

/** Which full paths are taken: the paths in `taken`, and every path `exists` says yes to. */
export type NameRule = { taken: Set<string>; exists: (path: string) => Promise<boolean> };

/** The first free full path out of `<name>`, `<stem>-2<ext>` … `<stem>-9999<ext>` in `folder`. */
export async function freeName(
  folder: string,
  name: string,
  taken: Set<string>,
  exists: (path: string) => Promise<boolean>,
): Promise<string> {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 1; n <= LAST_NUMBER; n += 1) {
    const candidate = join(folder, n === 1 ? name : `${stem}-${n}${ext}`);
    if (!taken.has(candidate) && !(await exists(candidate))) return candidate;
  }
  throw new RetouchError("no_free_name", NO_FREE_NAME);
}

/**
 * Gives the part file its final name: `target`, or the next free name after it, and returns that path. It never
 * replaces a file. A hard link is made first and the part removed after, so the file appears whole, and only where
 * nothing is. Where hard links are not supported the part is renamed, after checking the name is still free.
 * The placed path is added to `rule.taken`.
 */
export async function placeFile(
  part: string,
  target: string,
  rule: NameRule = { taken: new Set(), exists: onDisk },
): Promise<string> {
  const folder = dirname(target);
  const name = basename(target);
  for (;;) {
    const candidate = await freeName(folder, name, rule.taken, rule.exists);
    try {
      await fs.link(part, candidate);
    } catch (error) {
      if (errorCode(error) === "EEXIST") {
        rule.taken.add(candidate);
        continue;
      }
      if (!NO_HARD_LINKS.has(errorCode(error) ?? "")) throw error;
      // A rename replaces what is at its target, so the disk is checked right before it. Between the check and the
      // rename another program could still create a file of this exact name: a gap of microseconds, on drives
      // without hard links only, for a name that was free a moment ago. Node has no rename that refuses to replace.
      if (await onDisk(candidate)) {
        rule.taken.add(candidate);
        continue;
      }
      await fs.rename(part, candidate);
      rule.taken.add(candidate);
      return candidate;
    }
    rule.taken.add(candidate);
    try {
      await fs.unlink(part);
    } catch (error) {
      // Both names point at our own new file. Take the new one away again so the part can be removed and retried.
      await fs.unlink(candidate).catch(() => undefined);
      throw error;
    }
    return candidate;
  }
}

type After = TemplateBody["after"];
/**
 * A batch while its items run: the names its files got, the files made, and each item's place in the batch (from 1, for
 * numbered names), read once when it is needed.
 */
type Run = { after: After; taken: Set<string>; done: string[]; places: Map<string, number> | null };
/** An item that runs. `over` resolves when it has ended: its part files dealt with, its row marked, the next ones started. */
export type Running = {
  row: ExportRow; run: Run; controller: AbortController; over: Promise<void>;
  /** The customer (or the removal of its session) ended it, not the app's closing. */
  cancelled: boolean;
  /** The output name kept for it, as `nameKey` gives it. */
  name: string | null;
  /** The photo it may still have to pay for: the licence counts it when another item asks. `over`: it no longer has to. */
  paying: { photoKey: string; over: Promise<void>; end: () => void } | null;
};
/** The item being worked on, the part file it has made so far, and the folder a RAW was developed in for it, and what ends the pin on its opened .urxm. */
export type Job = {
  row: ExportRow; photo: PhotoRow; folder: string; part: string | null; signal: AbortSignal; developDir: string | null; unpin: (() => void) | null;
  running: Running; engine: EngineLike;
};
/** A job before it has an engine. */
export type EarlyJob = Omit<Job, "engine">;

/**
 * The licence as the exporter sees it: the check before the engine, the spend after it (before the file is named),
 * and the word that a batch made files.
 */
export type ExportGate = {
  /** `running`: the photos of the exports that run beside this one, which may each still need a credit. */
  ensureForExport(kind: ExportKind, photoKey: string, running: string[]): Promise<void>;
  recordSpend(entry: SpendEntry): Promise<void>;
  batchFinished(): void;
};

export type ExporterOptions = {
  library: Library;
  /** The engines the exports run on. The exporter sets its size (`setWorkers`); who made it closes it. */
  pool: Pick<EnginePool<PoolEngine>, "run" | "resize" | "cancel" | "keepsStopping" | "renew">;
  /** How many exports run at once while the customer has chosen no number: 1 by default. */
  workers?: number;
  /**
   * Runs the rows that go to Retouch4me Cloud, `most` at once (1 to 8, 4 by default) beside our own engine's. Without it
   * they fail. `now`: the time of this computer in ms. `onRefused`: the server refused one for a reason of the account.
   */
  cloud?: { client: Pick<CloudClient, "accountId" | "licensed" | "answers" | "forAccount">; most?: number; sleep?: Sleep; now?: () => number; onRefused?: () => void };
  /** Checked before every export and Save back; a retouched one is spent before its file gets its name. */
  licence: ExportGate;
  /** Called with the export id after every change to an export row. */
  onChange: (exportId: string) => void;
  /** Opens the files in Photoshop or shows the first one's folder. "missing" when Photoshop isn't installed. */
  afterExport: (action: "photoshop" | "folder", files: string[]) => Promise<"done" | "missing">;
  /** The folder the importer keeps each photo's cache in: the engine keeps its retouch files in a folder per photo here. */
  cacheDir: string;
  /** Shows the customer a notice. */
  notify: (title: string, lines: string[]) => void;
  /** Takes the notice with this title back, if it still shows. */
  unnotify?: (title: string) => void;
  /** The title of the notice that shows now, or null. */
  noticeShown?: () => string | null;
  /** Called with the photo id after a RAW export that read the photo's working copy. */
  onRawUsed?: (photoId: string) => void;
  /** The .urxm key, or null when this build has none (a .urxm export, or an export of a .urxm photo, then fails). This build's own key by default. */
  urxmKey?: () => Buffer | null;
  /** Called with the photo id before a .urxm photo's decrypted TIFF is used, and waited for. */
  onUrxmUsed?: (photoId: string) => void | Promise<void>;
  /** Keeps a .urxm photo's decrypted TIFF from the copy limit until the function it returns is called: when its export ends. */
  pinUrxm?: (photoId: string) => () => void;
  /** The app version written in a .urxm file. */
  appVersion?: string;
  statfs?: (folder: string) => Promise<{ bavail: number; bsize: number }>;
  /** Runs it after `ms`; the function it returns takes that back. */
  later?: (run: () => void, ms: number) => () => void;
  log?: (...args: unknown[]) => void;
};

/**
 * The export queue: exports and Save back, up to `workers` items at once across all batches, first queued first, never
 * two of one photo. Items for Retouch4me Cloud have a limit of their own, and need one of our engines only to make the
 * file that is sent and the final file. The library's rows are the queue: an item that waits is a `waiting` row, so it
 * survives a restart, after which the queue is paused until the customer resumes it. Every file is written as a part
 * file beside its target and only then gets its name. A new file never takes a name that is in use; Save back is the
 * only time a file is replaced: the very file the photo came from, after the customer was asked (`saveBackQuestion`).
 */
export class Exporter {
  private readonly library: Library;
  private readonly cacheDir: string;
  private readonly pool: ExporterOptions["pool"];
  private readonly licence: ExportGate;
  private readonly cloud: CloudRows;
  private readonly onChange: (exportId: string) => void;
  private readonly afterExport: ExporterOptions["afterExport"];
  private readonly notify: ExporterOptions["notify"];
  private readonly onRawUsed: NonNullable<ExporterOptions["onRawUsed"]>;
  private readonly urxmKey: NonNullable<ExporterOptions["urxmKey"]>;
  private readonly onUrxmUsed: NonNullable<ExporterOptions["onUrxmUsed"]>;
  private readonly pinUrxm: NonNullable<ExporterOptions["pinUrxm"]>;
  private readonly appVersion: string;
  private readonly statfs: NonNullable<ExporterOptions["statfs"]>;
  private readonly later: NonNullable<ExporterOptions["later"]>;
  private readonly log: (...args: unknown[]) => void;
  private readonly runs = new Map<string, Run>();
  /** By export id. */
  private readonly running = new Map<string, Running>();
  /** How items ended whose row could not be told, by export id: `settleStuck` writes it. */
  private readonly unwritten = new Map<string, () => void>();
  /** The stuck rows being settled after a change of the queue, or null: once at a time. */
  private tidying: Promise<void> | null = null;
  /** Takes the planned next try of the queue back (`goOnLater`); null when none is planned. */
  private dropGoOn: (() => void) | null = null;
  /** The newest changes of rows, for the window. */
  readonly changes = new ChangeLog();
  /** The output names of the running items (`nameKey`): no two items are ever given the same one. */
  private readonly names = new Set<string>();
  /** Files get their final names one after another, so no two items look at the same free name. */
  private placing: Promise<unknown> = Promise.resolve();
  private isPaused: boolean;
  private most: number;
  /** Set when the app quits (`close`): nothing is started any more. */
  private leaving = false;
  /** Aborted when the engines have stopped after that: nothing is waited for any more. */
  private readonly closing = new AbortController();
  private afterActions: Promise<void> = Promise.resolve();

  constructor(o: ExporterOptions) {
    this.library = o.library;
    this.cacheDir = o.cacheDir;
    this.pool = o.pool;
    this.licence = o.licence;
    this.onChange = o.onChange;
    this.afterExport = o.afterExport;
    this.notify = o.notify;
    this.onRawUsed = o.onRawUsed ?? (() => undefined);
    this.urxmKey = o.urxmKey ?? urxmKey;
    this.onUrxmUsed = o.onUrxmUsed ?? (() => undefined);
    this.pinUrxm = o.pinUrxm ?? (() => () => undefined);
    this.appVersion = o.appVersion ?? UNKNOWN_VERSION;
    this.statfs = o.statfs ?? ((folder) => fs.statfs(folder));
    this.later = o.later ?? ((run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    });
    this.log = o.log ?? ((...args) => console.error(...args));
    this.cloud = new CloudRows(o.cloud, {
      library: o.library, pool: o.pool, cacheDir: o.cacheDir, leaving: () => this.leaving, paused: () => this.isPaused, closing: this.closing.signal, onDisk,
      templateOf: (row) => this.templateOf(row),
      checkSpace: (folder, photo, template) => this.checkSpace(folder, photo, template),
      source: (job) => this.source(job),
      anySource: (job) => this.anySource(job),
      exportItem: (job) => this.exportItem(job),
      writeFile: (job, source, licensed) => this.writeFile(job, source, licensed),
      noteRawUsed: (photoId) => this.noteRawUsed(photoId),
      letGo: (job) => this.letGo(job),
      untilClosed: (work) => this.untilClosed(work),
      untilAborted: (signal, work) => this.untilAborted(signal, work),
      fail: (job, error) => this.fail(job, error),
      lastWrite: (row, change) => this.lastWrite(row, change),
      notify: (title) => this.notify(title, []),
      unnotify: o.unnotify ?? (() => undefined),
      noticeShown: o.noticeShown ?? (() => null),
      later: this.later,
      drain: () => this.drain(),
      changed: (exportId) => this.changed(exportId),
      log: this.log,
    });
    this.isPaused = this.library.setting(PAUSED) === "1";
    this.most = workersFrom(Number(this.library.setting(WORKERS) ?? o.workers ?? 1));
    this.pool.resize(this.most);
  }

  /** While it is paused nothing is started; what runs is finished. The library keeps it. */
  get paused(): boolean {
    return this.isPaused;
  }

  /** How many exports may run at once on our own engine. */
  get workers(): number {
    return this.most;
  }

  /** The id of the signed-in account, whose rows go to the cloud; null when no one is signed in. */
  get accountId(): string | null {
    return this.cloud.accountId;
  }

  /** The licence changed. After another sign-in, or a sign-out, the cloud's rows and cancels follow it. Nothing happens before `recover`. */
  accountChanged(): void {
    this.cloud.accountChanged();
  }

  /** What a sign-out leaves waiting for this account: its unfinished photos for the cloud, and its cancels the server does not know of. */
  cloudWaits(): { photos: number; cancels: number } {
    const { accountId } = this;
    if (accountId === null) return { photos: 0, cancels: 0 };
    return {
      photos: this.library.cloudLeft(accountId).unfinished,
      cancels: this.library.pendingCancels().filter(({ remote }) => accountOf(remote) === accountId).length,
    };
  }

  /** Whether an export runs now. */
  get busy(): boolean {
    return this.running.size > 0;
  }

  /** Lets the running exports finish and starts no other, also after a restart, until `resume`. */
  pause(): void {
    this.library.setSetting(PAUSED, "1");
    this.isPaused = true;
    this.forgetGoOn();
    this.cloud.stopAsking();
  }

  /** Goes on, with the cloud's rows too when they were held. Engines that stopped too often are started afresh. */
  resume(): void {
    this.library.clearSetting(PAUSED);
    this.isPaused = false;
    this.pool.renew();
    this.cloud.tryNow();
    this.drain();
  }

  /** How many exports run at once, 1 to 4. With fewer than before, what runs is finished first. */
  setWorkers(n: number): void {
    this.most = workersFrom(n);
    this.library.setSetting(WORKERS, String(this.most));
    this.pool.resize(this.most);
    this.drain();
  }

  /** The engine chosen for the session of these photos. One batch has one engine: photos of sessions that differ are refused. */
  engineOf(photoIds: string[]): EngineId {
    const sessions = new Set(this.photos(photoIds).map((photo) => photo.sessionId));
    const [engine = "local", ...others] = new Set([...sessions].map((id) => this.library.sessionEngine(id)));
    if (others.length > 0) throw invalidRequest();
    return engine;
  }

  /**
   * Queues the photos with this template, in this order, on `engine`, which the caller has checked (`ExportStart`).
   * `unitCredits` is the price of one photo in the cloud that the customer was shown: no row takes another. A cloud row
   * also keeps the account that is signed in now: it is sent for no other, and without one it is refused. Photos no
   * longer in the library are left out.
   */
  exportPhotos(photoIds: string[], template: Template, engine: EngineId, unitCredits: number | null = null): string {
    const body = checkTemplate(template.body);
    const { accountId } = this;
    if (engine !== "local" && accountId === null) throw new RetouchError("licence_required", NEEDS_SIGN_IN);
    const remote = engine === "local" ? null : { ...(unitCredits === null ? {} : { unitCredits }), account: accountId! };
    return this.queueBatch(this.photos(photoIds), engine, { kind: "export", templateId: template.id, template: body, remote });
  }

  /**
   * The photos Save back would write, after its checks: each came from Lightroom, as a TIFF or PSD, and is processed by
   * our own engine. Throws the first refusal. Photos no longer in the library are left out. Nothing is queued.
   */
  saveBackPhotos(photoIds: string[]): PhotoRow[] {
    const photos = this.photos(photoIds);
    for (const photo of photos) {
      if (photo.snapshotPath === null) throw new RetouchError("not_lightroom", NOT_LIGHTROOM);
      if (photo.format !== "tiff" && photo.format !== "psd") throw new RetouchError("refused", SAVE_BACK_ONLY);
    }
    if (this.engineOf(photoIds) !== "local") throw new RetouchError("save_back_ours", SAVE_BACK_OURS);
    return photos;
  }

  /** The ticked tools that do nothing on these photos on our own engine: what Save back says before it starts. */
  leftOut(photos: PhotoRow[]): LeftOutCount[] {
    return leftOutOf(photos.map((photo) => selectionOf(photo, "local")));
  }

  /** Queues Lightroom's copies to be written again. Nothing is queued when any photo is refused. */
  saveBack(photoIds: string[]): string {
    const photos = this.saveBackPhotos(photoIds);
    return this.queueBatch(photos, "local", { kind: "save-back", templateId: null, template: null });
  }

  /**
   * What the licence is asked for these photos on our own engine, in this order: `retouch` for a photo a tool will run
   * on, else `develop`, keyed by its fingerprint ("" when it has none). Photos no longer in the library are left out.
   */
  licenceItems(photoIds: string[]): { kind: ExportKind; photoKey: string }[] {
    return this.photos(photoIds).map((photo) => ({
      kind: selectionOf(photo, "local").tools.length > 0 ? "retouch" : "develop",
      photoKey: photo.sha256 ?? "",
    }));
  }

  /**
   * Runs a failed or stopped item again, on the same row and with its frozen template. Other items are left alone. An item
   * for the cloud that another account queued is refused, and stays as it is; so is one with an unsent cancel while no
   * account is known. That is looked at again right before the row waits again: the account may have gone meanwhile.
   * `sameJob`: only the job it has is taken up. When that one fails it is said, and no new one, which costs, is made.
   */
  async retry(exportId: string, sameJob = false): Promise<void> {
    const known = this.library.export(exportId);
    if (known) this.cloud.checkRetry(known);
    if (await this.settleStuck((row) => row.id === exportId)) this.drain();
    const row = this.library.export(exportId);
    if (row?.status === "failed" || row?.status === "stopped") await this.requeue([row], sameJob);
  }

  /**
   * Retry failed: every failed or stopped item of the batch waits again, as with Retry, in the order they were first
   * queued. Its template's action runs once, after the last of them. A batch has one account, and is refused as with Retry.
   */
  async retryBatch(batchId: string): Promise<void> {
    for (const row of this.library.batchToRetry(batchId)) this.cloud.checkRetry(row);
    await this.settleStuck((row) => row.batchId === batchId);
    await this.requeue(this.library.batchToRetry(batchId));
  }

  /**
   * Stops an item: a waiting one at once, a running one through its engine. Finished items are left alone. One that is
   * stuck (`settleStuck`) is settled first, and what it held back may start.
   */
  async cancel(exportId: string): Promise<void> {
    const stop = () => {
      const running = this.running.get(exportId);
      if (running) return this.end(running);
      const row = this.library.export(exportId);
      if (row?.status !== "waiting") return;
      this.change(exportId, { status: "stopped", message: CANCELLED, finishedAt: now() });
      if (row.remote) this.cloud.drop(row, row.photoId);
      this.cloud.sayWhatWaits();
      this.settle(row.batchId);
    };
    stop();
    if (!(await this.settleStuck((row) => row.id === exportId))) return;
    stop();
    this.drain();
  }

  /** Stops every item of the batch that is not finished. Only the engines that run its items are ended. */
  async cancelBatch(batchId: string): Promise<void> {
    const stop = () => {
      this.stopWaiting({ batchId });
      for (const running of [...this.running.values()]) if (running.row.batchId === batchId) this.end(running);
    };
    stop();
    if (!(await this.settleStuck((row) => row.batchId === batchId))) return;
    stop();
    this.drain();
  }

  /**
   * At start, before anything is queued: items the last run left working wait again, and their part files are deleted.
   * Only a `.<name>.<uuid>.part` file that the row names is ever deleted (and the .urxm made from it), in the folder it
   * was written in, or in the folder its photo is in now (`removeParts`). One whose finished file was already in place is
   * done. When any item waits, the queue is paused: nothing starts by itself.
   * Then the part files that finished items still name (they could not be deleted at the time) are tried again, and the
   * server gets the cancels that it could not be sent.
   */
  async recover(): Promise<void> {
    const unfinished = new Set<string>();
    for (const row of this.library.unfinishedExports()) {
      unfinished.add(row.id);
      if (this.running.has(row.id) || (row.status === "waiting" && row.partPath === null)) continue;
      await this.settleRow(row);
    }
    if (this.library.nextWaiting(1).length > 0) this.pause();
    this.cloud.recover();
    for (const row of this.library.exportsWithPart()) {
      if (unfinished.has(row.id) || this.running.has(row.id)) continue;
      if (!row.partPath || (await this.removeParts(row, row.partPath)) !== "gone") continue;
      this.forgetPart(row);
    }
  }

  /**
   * Settles an unfinished row that nothing runs. How its item ended is written when that is known (`unwritten`). Else its
   * part files are deleted, and it is done when its finished file is in place, or waits again. Throws when the library
   * cannot be written. A row that changed meanwhile is left alone.
   */
  private async settleRow(row: ExportRow): Promise<void> {
    const ended = this.unwritten.get(row.id);
    if (ended) {
      ended();
      this.unwritten.delete(row.id);
      this.settle(row.batchId);
      return;
    }
    const placedAt = await this.wasPlaced(row);
    let partPath = row.partPath;
    if (partPath && (await this.removeParts(row, partPath)) === "gone") partPath = null;
    if (this.leaving || this.running.has(row.id) || this.unwritten.has(row.id) || this.library.export(row.id)?.status !== row.status) return;
    if (placedAt === null) {
      const none = { partPath, targetPath: null, sha256: null };
      // The app ended between a cancel and the end of its item: nothing of it is sent again, and `CloudRows.recover` sends the cancel.
      if (row.remote?.cancel === "pending") this.change(row.id, { status: "stopped", message: CANCELLED, finishedAt: now(), ...none });
      else this.change(row.id, { status: "waiting", message: null, startedAt: null, finishedAt: null, ...none });
      return;
    }
    if (row.kind === "save-back") this.library.updatePhoto(row.photoId, { savedBackSha256: row.sha256 });
    // The file's time is when the export ended. Where it cannot be (another computer's clock), the start is forgotten, and
    // a time later than now is not used: how long an export took is read from a row only when it is true.
    const latest = now();
    const known = row.startedAt !== null && row.startedAt <= placedAt && placedAt <= latest;
    this.change(row.id, {
      status: "done", message: null, partPath, finishedAt: placedAt <= latest ? placedAt : latest, ...(known ? {} : { startedAt: null }),
    });
    if (row.remote) await this.cloud.removeFiles(row.id, row.photoId);
    this.settle(row.batchId);
  }

  /**
   * Settles the rows that are `working` although nothing runs them: the library could not be written when their item
   * ended. Returns whether there were any. Each is tried; then it throws when one still cannot be settled.
   */
  private async settleStuck(which: (row: ExportRow) => boolean = () => true): Promise<boolean> {
    const stuck = this.stuck(which);
    const failures: unknown[] = [];
    for (const row of stuck) if (!this.running.has(row.id)) await this.settleRow(row).catch((error: unknown) => failures.push(error));
    if (failures.length > 0) throw failures[0];
    return stuck.length > 0;
  }

  private stuck(which: (row: ExportRow) => boolean): ExportRow[] {
    return this.library.workingExports().filter((row) => !this.running.has(row.id) && which(row));
  }

  /**
   * When the item's finished file got its bytes, if it has its name although the row is still working: the app ended, or
   * the library could not be written, between the two. Null when it is not there. The row got the name and the hash right
   * before (`placedAs`).
   */
  private async wasPlaced(row: ExportRow): Promise<string | null> {
    if (row.status !== "working" || row.targetPath === null || row.sha256 === null) return null;
    try {
      if ((await sha256Of(row.targetPath)) !== row.sha256) return null;
      return (await fs.stat(row.targetPath)).mtime.toISOString();
    } catch (error) {
      if (!isGone(error)) this.log("Could not read a file to see whether its export was finished:", error);
      return null;
    }
  }

  /** The row's leftover is gone: clears its path, and the message that says it is in the way, which is no longer true. */
  private forgetPart(row: ExportRow): void {
    this.change(row.id, row.message === STUCK ? { partPath: null, message: null } : { partPath: null });
  }

  /**
   * Before a session is removed, and its rows with it: cancels its waiting and running exports, then deletes every part
   * file its rows still name. True when nothing is left. False when a file could not be deleted: its row keeps the path,
   * and the session must stay, because nothing else knows where the file is. When that is because a folder the
   * file may be in is not there, it throws instead, with a message that names the folder. It throws also when the
   * library cannot be written: it never goes on for ever.
   */
  async clearSession(sessionId: string): Promise<boolean> {
    const ofSession = (row: ExportRow) => this.library.photo(row.photoId)?.sessionId === sessionId;
    const settled = new Set<string>();
    for (;;) {
      this.stopWaiting({ sessionId });
      const running = [...this.running.values()].filter((item) => ofSession(item.row));
      if (running.length > 0) {
        for (const item of running) this.end(item);
        await Promise.all(running.map((item) => item.over));
        continue;
      }
      const stuck = this.stuck(ofSession);
      if (stuck.length > 0) {
        for (const { id } of stuck) {
          if (this.leaving || settled.has(id)) throw new Error("An export of the session could not be settled.");
          settled.add(id);
        }
        await this.settleStuck(ofSession);
        continue;
      }
      let left = false;
      let away: string | null = null;
      for (const row of this.library.exportsWithPart()) {
        if (!ofSession(row) || this.running.has(row.id)) continue;
        const parts = await this.removeParts(row, row.partPath!);
        if (parts === "gone") this.forgetPart(row);
        else if (parts === "left") left = true;
        else away ??= parts.away;
      }
      if (away !== null) throw new RetouchError("export_left", `${folderGone(away)} Connect it, then try again.`);
      if (left) return false;
      // An export queued or tried again meanwhile is cancelled too.
      if (!this.library.unfinishedExports().some(ofSession)) return true;
    }
  }

  /**
   * When the app quits, before the library closes: starts nothing more, waits until the engines have stopped (`engines`),
   * then ends what still runs. Those items wait for the next start, with the rest of the queue; their part files are
   * deleted, and one that cannot be deleted keeps its row's path. An engine's reply is not waited for any more then.
   * How an item ended that could not be written before is written now, if it can be.
   */
  async close(engines: Promise<unknown> = Promise.resolve()): Promise<void> {
    this.leaving = true;
    this.forgetGoOn();
    this.cloud.stopAsking();
    await engines.catch((error: unknown) => this.log("The export engines did not stop cleanly:", error));
    this.closing.abort();
    const running = [...this.running.values()];
    for (const item of running) item.controller.abort();
    await Promise.all([...running.map((item) => item.over), this.tidying]);
    await Promise.all(this.cloud.work);
    for (const [id, write] of this.unwritten) {
      try {
        write();
        this.unwritten.delete(id);
      } catch (error) {
        this.log("How an export ended could not be saved:", error);
      }
    }
  }

  /** Resolves when nothing runs, nothing can start (the rest waits while it is paused) and every after-export action is over. */
  async idle(): Promise<void> {
    for (;;) {
      const actions = this.afterActions;
      await Promise.all([...[...this.running.values()].map((item) => item.over), this.tidying, ...this.cloud.work]);
      await actions;
      if (this.running.size === 0 && this.tidying === null && this.cloud.work.size === 0 && actions === this.afterActions) return;
    }
  }

  // ---------------------------------------------------------------- queue

  private photos(photoIds: string[]): PhotoRow[] {
    return photoIds.map((id) => this.library.photo(id)).filter((photo): photo is PhotoRow => photo !== null);
  }

  /** Every row keeps the engine and what will run on it. `retouch` is what our engine is sent: only the tools that run. */
  private queueBatch(photos: PhotoRow[], engine: EngineId, item: Pick<NewExport, "kind" | "templateId" | "template" | "remote">): string {
    const batchId = randomUUID();
    const rows = photos.map((photo): NewExport => {
      const workspace = rawWorkspaceOf(photo);
      if (workspace && !workspace.applied) {
        throw new RetouchError("invalid", "Open this photo in Retoucher before exporting it.");
      }
      const selection = selectionOf(photo, engine);
      return { ...item, photoId: photo.id, engine, selection, retouch: selection.tools.length > 0 ? selection.settings ?? null : null, raw: frozenRawOf(photo) };
    });
    for (const row of this.library.addExports(batchId, rows)) this.changed(row.id);
    this.cloud.sayWhatWaits();
    this.drain();
    return batchId;
  }

  /**
   * Failed or stopped items wait again, on their own rows. Their part files are removed first; an item another retry
   * queued meanwhile is left out. So is a .urxm item whose part files cannot be deleted: queued again, its row would
   * forget the path of the plain TIFF. Its message then says why it was not tried again.
   */
  private async requeue(rows: ExportRow[], sameJob = false): Promise<void> {
    const stuck = new Set<string>();
    for (const row of rows) {
      if (!row.partPath) continue;
      const removed = (await this.removeParts(row, row.partPath)) === "gone";
      if (!removed && row.template?.fileType === "urxm") stuck.add(row.id);
    }
    for (const id of stuck) this.change(id, { message: STUCK });
    const again = rows.filter((row) => !stuck.has(row.id));
    await this.cloud.beforeRetry(again);
    this.cloud.checkRetries(again.map((row) => row.id));
    for (const id of this.library.requeueExports(again.map((row) => row.id), sameJob)) this.changed(id);
    if (this.cloud.held && again.some((row) => row.engine !== "local")) this.cloud.tryNow();
    this.drain();
  }

  /** Stops the waiting items of a batch or a session. */
  private stopWaiting(of: { batchId: string } | { sessionId: string }): void {
    const stopped = this.library.stopWaiting(of, CANCELLED, now());
    for (const item of stopped) {
      this.changed(item.id);
      if (item.remote) this.cloud.drop(item, this.library.export(item.id)?.photoId ?? null);
    }
    this.cloud.sayWhatWaits();
    for (const batchId of new Set(stopped.map((item) => item.batchId))) this.settle(batchId);
  }

  /** Cancels a running item: its engine process is ended, and no other. */
  private end(running: Running): void {
    running.cancelled = true;
    this.cloud.note(running.row);
    running.controller.abort();
    this.pool.cancel(running.row.photoId);
  }

  /** The item's place in its batch, from 1, for a numbered name. The batch's ids are read once while it runs. */
  private placeInBatch(row: ExportRow, run: Run): number {
    if (!row.template?.addNumber) return 1;
    run.places ??= new Map(this.library.batchIds(row.batchId).map((id, i) => [id, i + 1]));
    return run.places.get(row.id) ?? 1;
  }

  /**
   * Starts waiting items until `workers` run, and as many of the cloud's as may. An item is `working` from here on, so
   * it is never found twice. Then rows that are stuck are settled, once for each time this is called. What is still left
   * then is tried again a little later (`goOnLater`).
   */
  private drain(): void {
    this.startWaiting();
    if (this.leaving || this.tidying) return;
    try {
      if (this.stuck(() => true).length === 0) return this.goOnLater();
    } catch (error) {
      this.log("The export queue could not be read:", error);
      return this.goOnLater();
    }
    this.tidying = this.settleStuck()
      .catch((error: unknown) => this.log("An export that ended could not be settled:", error))
      .then(() => {
        this.tidying = null;
        this.startWaiting();
        this.goOnLater();
      });
  }

  /**
   * When rows are left although nothing runs and the queue is not paused, the library could not be read or written: no
   * item's end will move the queue on, so a timer does.
   */
  private goOnLater(): void {
    if (this.dropGoOn || this.leaving || this.isPaused || this.running.size > 0) return;
    try {
      if (this.library.unfinishedCount() === 0) return;
      // Rows that are held go on when the hold ends, and those that wait for a sign-in with that.
      if (!this.library.unfinishedEngines().includes("local")) {
        if (this.cloud.waits) return;
        // So do those that wait for a licence, when it comes.
        const held = this.cloud.cannotStart();
        if (held && this.library.workingExports().length === 0 && this.library.nextWaiting(1, held.engine, held).length === 0) return;
      }
    } catch {
      // It cannot be told, so it is looked at again.
    }
    this.dropGoOn = this.later(() => {
      this.dropGoOn = null;
      if (!this.isPaused) this.drain();
    }, GO_ON_AFTER);
  }

  private forgetGoOn(): void {
    this.dropGoOn?.();
    this.dropGoOn = null;
  }

  private startWaiting(): void {
    const held = this.cloud.cannotStart();
    this.startOn("local", this.most, held);
    if (!this.cloud.waits) this.startOn("retouch4me", this.cloud.most, held);
  }

  /** `held`: the rows that can't start now; another row of their photo need not wait for them. */
  private startOn(engine: EngineId, most: number, held?: Held): void {
    const running = () => [...this.running.values()].filter((item) => item.row.engine === engine).length;
    while (!this.leaving && !this.isPaused && running() < most) {
      try {
        const [row] = this.library.nextWaiting(1, engine, held);
        if (!row) return;
        this.library.updateExport(row.id, { status: "working", message: null, startedAt: now(), attempts: row.attempts + 1 });
        this.start(row);
      } catch (error) {
        // The library cannot be read or written: the rows stay as they are, and the next change or `goOnLater` tries again.
        this.log("The export queue stopped:", error);
        return;
      }
    }
  }

  /** Runs one item. Nothing in here may throw: one item's trouble never stops the next. */
  private start(row: ExportRow): void {
    const run = this.runs.get(row.batchId) ?? { after: row.template?.after ?? "nothing", taken: new Set(), done: [], places: null };
    this.runs.set(row.batchId, run);
    const running: Running = { row, run, controller: new AbortController(), over: Promise.resolve(), cancelled: false, name: null, paying: null };
    this.running.set(row.id, running);
    // Reported only now that it counts as running: `busy` is true from its first change to its last.
    this.changed(row.id);
    running.over = this.runItem(running)
      .catch(async (error: unknown) => {
        this.log("An export item could not be finished:", error);
        await this.lastWrite(row, { status: "failed", message: GENERIC, finishedAt: now() });
        return null;
      })
      .then((made) => {
        if (made) run.done.push(made);
        if (running.name !== null) this.names.delete(running.name);
        this.running.delete(row.id);
        running.paying?.end();
        try {
          this.settle(row.batchId);
        } finally {
          this.drain();
        }
      })
      .catch((error: unknown) => this.log("The export queue stopped:", error));
  }

  /** After the last item of a batch, the template's action runs. */
  private settle(batchId: string): void {
    const run = this.runs.get(batchId);
    if (!run || this.leaving || this.library.batchUnfinished(batchId)) return;
    this.runs.delete(batchId);
    this.afterActions = this.afterActions.then(() => this.afterBatch(run));
    if (run.done.length === 0) return;
    try {
      this.licence.batchFinished();
    } catch (error) {
      this.log("Could not tell the licence the batch finished:", error);
    }
  }

  private async afterBatch(run: Run): Promise<void> {
    if (run.done.length === 0 || run.after === "nothing") return;
    const files = [...run.done];
    try {
      if (run.after === "photoshop") {
        if (files.length <= MOST_FOR_PHOTOSHOP) {
          if ((await this.afterExport("photoshop", files)) !== "missing") return;
          this.notify(FINISHED, [NO_PHOTOSHOP]);
        } else {
          this.notify(FINISHED, [MORE_THAN_10]);
        }
      }
      await this.afterExport("folder", files);
    } catch (error) {
      this.log("The action after the export failed:", error);
    }
  }

  // ---------------------------------------------------------------- items

  /** Runs one item, which is marked working, on an engine of the pool, and marks its row. Returns the file it made, or null. */
  private async runItem(running: Running): Promise<string | null> {
    const { row, controller: { signal } } = running;
    const photo = this.library.photo(row.photoId);
    if (!photo) return null;
    // A leftover part file that could not be deleted before is still on the row.
    const job: EarlyJob = {
      row, photo, folder: this.folderOf(row, photo), part: row.partPath, signal, developDir: null, unpin: null, running,
    };
    try {
      await this.clearLeftover(job);
      if (row.engine !== "local") return await this.cloud.run(job);
      return await this.pool.run(photo.id, (engine) => {
        if (signal.aborted) throw new RetouchError("cancelled", CANCELLED);
        const withEngine: Job = Object.assign(job, { engine });
        return row.kind === "save-back" ? this.saveBackItem(withEngine) : this.exportItem(withEngine);
      });
    } catch (error) {
      if (row.engine === "local") await this.fail(job, error);
      else await this.cloud.fail(job, error);
      return null;
    } finally {
      await this.letGo(job);
    }
  }

  /** The item needs its source no more: ends the pin on an opened .urxm, and removes the folder a RAW was developed in. */
  private async letGo(job: EarlyJob): Promise<void> {
    const { unpin, developDir } = job;
    Object.assign(job, { unpin: null, developDir: null });
    unpin?.();
    if (developDir) await this.removeDevelopDir(developDir);
  }

  /** Deletes the part files an earlier run left. A .urxm item does not run while its plain TIFF is there: its row would forget it. */
  private async clearLeftover(job: EarlyJob): Promise<void> {
    if (job.part === null) return;
    const gone = (await this.removeParts(job.row, job.part)) === "gone";
    if (!gone && job.row.template?.fileType === "urxm") throw new RetouchError("stuck", STUCK);
    job.part = null;
  }

  /** The row's template, and the key when it makes a .urxm. First of all: without a key nothing is developed, asked of the licence, sent or written. */
  private templateOf({ template }: ExportRow): { template: TemplateBody; key: Buffer | null } {
    if (!template) throw new Error("This export has no template.");
    const key = template.fileType === "urxm" ? this.urxmKey() : null;
    if (template.fileType === "urxm" && !key) throw new UrxmError("no-key");
    return { template, key };
  }

  private async exportItem(job: Job): Promise<string> {
    this.templateOf(job.row);
    const { source, workingCopy } = await this.anySource(job);
    const placed = await this.writeFile(job, source, true);
    if (workingCopy) this.noteRawUsed(job.photo.id);
    return placed;
  }

  private noteRawUsed(photoId: string): void {
    try {
      this.onRawUsed(photoId);
    } catch (error) {
      this.log("Could not note the RAW photo's use:", error);
    }
  }

  /**
   * Makes the item's file from `source` and marks its row done. `licensed`: the licence is asked first. A row of the
   * cloud has no settings of our engine (`retouch`), so no tool runs here for it and nothing is spent.
   */
  private async writeFile(job: Job, source: string, licensed: boolean): Promise<string> {
    const { row, photo, folder, signal, running } = job;
    const { template, key } = this.templateOf(row);
    const name = outputName(photo.name, template, this.placeInBatch(row, running.run));
    const free = await this.reserveName(running, folder, name);
    await this.checkSpace(folder, photo, template, row.retouch ? TOOL_ORDER.filter((tool) => row.retouch![tool].on).length : 0);
    const { kind, photoKey } = this.licenceOf(row, photo);
    if (licensed) await this.ensureLicence(running, kind, photoKey);
    let part = this.startPart(job, basename(free));
    // A .urxm is a TIFF to the engine; it is encrypted below.
    const engineTemplate: TemplateBody = key ? { ...template, fileType: "tiff" } : template;
    const result = await this.untilClosed(job.engine.request<ExportResult>(
      "export", { source, template: engineTemplate, part, ...this.retouchArgs(row, photo) }, { priority: "background", signal },
    ));
    if (signal.aborted) throw new RetouchError("cancelled", CANCELLED);
    let sha256 = result.sha256;
    if (key) {
      part = await this.encryptPart(job, part, { key, app: this.appVersion, profile: template.colourSpace, result, signal });
      sha256 = await sha256Of(part); // The row's hash is that of the .urxm file, not of the TIFF inside it.
      if (signal.aborted) throw new RetouchError("cancelled", CANCELLED);
    }
    await this.spend(row, photoKey);
    // A layered PSD over 2 GiB is a PSB: its name ends .psb, and the usual free-name rule applies to that name.
    const placed = await this.place(running, part, join(folder, result.format === "psb" ? name.replace(/\.psd$/i, ".psb") : name), sha256);
    job.part = null;
    await this.lastWrite(row, { status: "done", targetPath: placed, sha256, partPath: null, message: null, finishedAt: now() });
    return placed;
  }

  /** Nothing more is started until the customer presses Resume, and `why` is shown. A queue that is paused stays so, silently. */
  private pauseSaying(why: string): void {
    if (this.isPaused) return;
    this.isPaused = true; // also when the library cannot keep it: the row would start again at once
    this.forgetGoOn();
    try {
      this.pause();
    } catch (error) {
      this.log("The pause of the export queue could not be saved:", error);
    }
    this.notify(EXPORT_PAUSED, [why]);
  }

  private async saveBackItem(job: Job): Promise<string> {
    const { row, photo, folder, signal, running } = job;
    const copy = photo.path;
    if (!(await onDisk(copy))) throw new RetouchError("lightroom_gone", LIGHTROOM_GONE);
    const source = await this.source(job);
    const bits = photo.format === "psd" || photo.bits === 16 ? 16 : 8;
    await this.checkSpace(folder, photo, { size: { mode: "full" }, bits, layers: "flat" });
    const { kind, photoKey } = this.licenceOf(row, photo);
    await this.ensureLicence(running, kind, photoKey);
    const part = this.startPart(job, basename(copy));
    const result = await this.untilClosed(job.engine.request<ExportResult>(
      "export", { source, part, saveBack: true, ...this.retouchArgs(row, photo) }, { priority: "background", signal },
    ));
    if (signal.aborted) throw new RetouchError("cancelled", CANCELLED);
    await this.oneAtATime(async () => {
      if (!(await onDisk(copy))) throw new RetouchError("lightroom_gone", LIGHTROOM_GONE);
      // Lightroom's copy is replaced only while it is still what was sent here, or what the last Save back wrote: edits
      // Lightroom made to it since are never written over.
      const found = await sha256Of(copy);
      if (found !== photo.sha256 && found !== photo.savedBackSha256) throw new RetouchError("lightroom_changed", LIGHTROOM_CHANGED);
      // Spent only once the Save back will land (a refused one costs nothing), and before Lightroom's copy is replaced.
      await this.spend(row, photoKey);
      this.placedAs(row, copy, result.sha256);
      // The one place where a file is replaced: Lightroom's edit copy, or an original that was opened with the app from
      // Windows, which arrives the same way. That is why the question before it names files and folders.
      await fs.rename(part, copy);
    });
    job.part = null;
    await this.lastWrite(row, { status: "done", targetPath: copy, sha256: result.sha256, partPath: null, message: null, finishedAt: now() });
    return copy;
  }

  /**
   * The first free name for the item's file, kept for it until it ends. The disk and the library are asked in between, so
   * the name is looked at once more right before it is kept.
   */
  private async reserveName(running: Running, folder: string, name: string): Promise<string> {
    for (;;) {
      const free = await freeName(folder, name, running.run.taken, async (path) => this.names.has(nameKey(path)) || (await this.isTaken(path)));
      const key = nameKey(free);
      if (this.names.has(key)) continue;
      this.names.add(key);
      running.name = key;
      return free;
    }
  }

  /** Gives the item's file its name: `target`, or the next free one, never a name kept for another item. */
  private place(running: Running, part: string, target: string, sha256: string): Promise<string> {
    const exists = async (path: string) => {
      const key = nameKey(path);
      return (key !== running.name && this.names.has(key)) || (await this.isTaken(path));
    };
    return this.oneAtATime(async () => {
      const { taken } = running.run;
      this.placedAs(running.row, await freeName(dirname(target), basename(target), taken, exists), sha256);
      return placeFile(part, target, { taken, exists });
    });
  }

  /** Notes on the row, right before a file gets its name, where it goes and its hash: `recover` then knows a finished file. */
  private placedAs(row: ExportRow, targetPath: string, sha256: string): void {
    this.library.updateExport(row.id, { targetPath, sha256 });
  }

  /** Runs these one after another, whichever item they are for. */
  private oneAtATime<T>(run: () => Promise<T>): Promise<T> {
    const mine = this.placing.then(run);
    this.placing = mine.catch(() => undefined);
    return mine;
  }

  /**
   * Asks the licence for this item, with the photos of the running items that may each still take a credit. While there
   * are such items a refusal for credits is not final, because one that fails takes none: the item then waits until one
   * of them is over and asks again. An item that waits is not counted itself, so two never wait for each other.
   */
  private async ensureLicence(running: Running, kind: ExportKind, photoKey: string): Promise<void> {
    const { signal } = running.controller;
    for (;;) {
      const others = [...this.running.values()].flatMap((item) => (item.paying === null ? [] : [item.paying]));
      if (kind === "retouch") {
        let end!: () => void;
        const over = new Promise<void>((resolve) => { end = resolve; });
        running.paying = { photoKey, over, end };
      }
      try {
        return await this.untilClosed(this.licence.ensureForExport(kind, photoKey, others.map((other) => other.photoKey)));
      } catch (error) {
        running.paying?.end();
        running.paying = null;
        if (others.length === 0 || !(error instanceof RetouchError && error.code === "offline_credits_used")) throw error;
      }
      await this.untilAborted(signal, this.untilClosed(Promise.race(others.map((other) => other.over))));
    }
  }

  /** The promise, but refused with Cancelled as soon as the app quits: what it waits for may never come then. */
  private untilClosed<T>(work: Promise<T>): Promise<T> {
    return this.untilAborted(this.closing.signal, work);
  }

  /** The promise, but refused with Cancelled as soon as `signal` is aborted. */
  private untilAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const stop = () => reject(new RetouchError("cancelled", CANCELLED));
      if (signal.aborted) stop();
      signal.addEventListener("abort", stop, { once: true });
      void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
    });
  }

  /**
   * What the licence is asked for this item: `retouch` when its stored tools have one on, else `develop`, and the
   * photo's fingerprint. A retouched item of a photo with no fingerprint fails (with the general words).
   */
  private licenceOf(row: ExportRow, photo: PhotoRow): { kind: ExportKind; photoKey: string } {
    const kind: ExportKind = row.retouch && anyOn(row.retouch) ? "retouch" : "develop";
    if (kind === "retouch" && !photo.sha256) throw new Error(NO_FINGERPRINT);
    return { kind, photoKey: photo.sha256 ?? "" };
  }

  /**
   * Stores the spend of a retouched item, after the engine wrote its part file and before the file gets its name, so
   * no named file is ever unpaid. The licence's budget check came right before this item's engine call, and counted
   * the items that ran beside it. A store that cannot be written fails the item, and its part file is removed. A develop item spends nothing.
   */
  private async spend(row: ExportRow, photoKey: string): Promise<void> {
    if (!row.retouch || !anyOn(row.retouch)) return;
    await this.licence.recordSpend({ ...spendKeys(photoKey, row.retouch, row.id), photoKey, exportId: row.id, spentAt: now() });
  }

  /** What the engine's export request gets for the item's stored settings: nothing at all when no tool is on. */
  private retouchArgs(row: ExportRow, photo: PhotoRow): { retouch?: { settings: RetouchSettings; cacheDir: string } } {
    if (!row.retouch || !anyOn(row.retouch)) return {};
    return { retouch: { settings: row.retouch, cacheDir: join(this.cacheDir, photo.id) } };
  }

  /** The file an export reads, whatever the photo's format. `workingCopy`: it is a RAW photo's own. */
  private async anySource(job: Job): Promise<{ source: string; workingCopy: boolean }> {
    return job.photo.format === "raw" ? this.rawSource(job) : { source: await this.source(job), workingCopy: false };
  }

  /** The file the engine reads: a .urxm photo's decrypted TIFF, Lightroom's snapshot, else the original. Fails when the photo is missing. */
  private async source(job: EarlyJob): Promise<string> {
    const { photo } = job;
    if (photo.status === "missing") throw new RetouchError("missing", photo.message ?? MISSING);
    if (photo.format === "urxm") {
      job.unpin = this.pinUrxm(photo.id); // The engine reads this TIFF until the export ends.
      return (await openUrxmPhoto(photo, { cacheDir: this.cacheDir, urxmKey: this.urxmKey, onUrxmUsed: this.onUrxmUsed })).path;
    }
    const source = photo.snapshotPath ?? photo.path;
    if (!(await onDisk(source))) throw new RetouchError("missing", MISSING);
    return source;
  }

  /**
   * The file a RAW export reads, always in a folder of this item's own (`export-<uuid>`), which `runItem` removes when the
   * item ends: a hard link to (or else a copy of) the photo's working copy when its `developed.json` has the frozen key
   * and the TIFF's length and modified time, checked again on the link, so a develop that replaces the working copy
   * meanwhile (the engine writes a part file and renames it) or the copy limit cannot change what is exported; else the RAW
   * developed with the frozen recipe into that folder. A develop refusal fails the item with the engine's message.
   */
  private async rawSource(job: Job): Promise<{ source: string; workingCopy: boolean }> {
    const { row, photo, signal } = job;
    if (photo.status === "missing") throw new RetouchError("missing", photo.message ?? MISSING);
    const frozen = row.raw ?? frozenRawOf(photo);
    if (!frozen) throw rawOf(photo)?.newer ? new RetouchError("newer", RAW_WORDS.newer) : new Error("This RAW export has no recipe.");
    const own = join(this.cacheDir, photo.id);
    const dir = join(own, `export-${randomUUID()}`);
    job.developDir = dir;
    if (frozen.recipeKey !== null && (await workingCopyIs(own, frozen.recipeKey))) {
      const mine = await this.ownCopy(own, dir, frozen.recipeKey);
      if (mine) return { source: mine, workingCopy: true };
    }
    if (!(await onDisk(photo.path))) throw new RetouchError("missing", MISSING);
    const result = await this.untilClosed(job.engine.request<DevelopResult>(
      "develop", { path: photo.path, cacheDir: dir, recipe: frozen.recipe }, { priority: "background", signal },
    ));
    if (signal.aborted) throw new RetouchError("cancelled", CANCELLED);
    const answered = parseRecipe(result.recipe);
    if (!answered || !sameRecipe(answered, frozen.recipe)) throw new Error("The engine developed another recipe than the one it was sent.");
    return { source: result.developed, workingCopy: false };
  }

  /**
   * The working copy as a file of the export's own folder: a hard link, else a copy. Null when neither can be made, or
   * when the file made is no longer the one for `recipeKey` (it was replaced meanwhile); then nothing is left in `dir`.
   * A copy does not show that by its time, so the working copy is checked once more after it.
   */
  private async ownCopy(own: string, dir: string, recipeKey: string): Promise<string | null> {
    const working = join(own, WORKING_COPY);
    const mine = join(dir, WORKING_COPY);
    try {
      await fs.mkdir(dir, { recursive: true });
      let linked = true;
      try {
        await fs.link(working, mine);
      } catch {
        linked = false;
        await fs.copyFile(working, mine);
      }
      if ((await workingCopyIs(own, recipeKey, mine, linked)) && (linked || (await workingCopyIs(own, recipeKey)))) return mine;
    } catch (error) {
      if (!isGone(error)) this.log("The working copy could not be linked for an export:", error);
    }
    await fs.rm(mine, { force: true }).catch(() => undefined);
    return null;
  }

  /** Removes the folder a RAW was developed in for one export. */
  private async removeDevelopDir(folder: string): Promise<void> {
    try {
      await fs.rm(folder, { recursive: true, force: true });
    } catch (error) {
      this.log("Could not delete the folder a RAW was developed in for an export:", error);
    }
  }

  private async checkSpace(
    folder: string, photo: PhotoRow, template: Pick<TemplateBody, "size" | "bits" | "layers">, toolsOn = 0,
  ): Promise<void> {
    let free: number;
    try {
      const stats = await this.statfs(folder);
      free = stats.bavail * stats.bsize;
    } catch (error) {
      if (isGone(error)) throw new RetouchError("folder_missing", folderGone(folder));
      this.log("Could not read the free space:", error); // The engine still stops on a full disk.
      return;
    }
    if (photo.width === null || photo.height === null) return;
    if (free < estimateBytes(photo.width, photo.height, template, toolsOn)) throw new RetouchError("no_space", noSpace(folder));
  }

  /** The part file's path, recorded on the row before the engine starts. */
  private startPart(job: Job, name: string): string {
    // The row is the only record of the part file: without one (its session was removed) none is made.
    if (!this.library.export(job.row.id)) throw new RetouchError("cancelled", CANCELLED);
    const part = join(job.folder, `.${name}.${randomUUID()}.part`);
    job.part = part;
    this.change(job.row.id, { partPath: part });
    return part;
  }

  /**
   * Makes the encrypted part of a .urxm export and deletes the plain TIFF part, then records the new part on the row and
   * returns it. Until the TIFF is gone the row names the TIFF: the encrypted part can be found from it (`removeParts`).
   * A TIFF in a folder that is not there cannot be told deleted, so the folder is checked before and after.
   */
  private async encryptPart(job: Job, tiffPart: string, options: Parameters<typeof wrapTiff>[2]): Promise<string> {
    const part = urxmPartFor(tiffPart);
    await wrapTiff(tiffPart, part, options);
    if (!(await onDisk(job.folder))) throw new RetouchError("folder_missing", folderGone(job.folder));
    if (!(await this.removePart(tiffPart))) throw new Error("The plain TIFF of a .urxm export could not be deleted.");
    if (!(await onDisk(job.folder))) throw new RetouchError("folder_missing", folderGone(job.folder));
    job.part = part;
    this.change(job.row.id, { partPath: part });
    return part;
  }

  /**
   * Removes the part files, then marks the item failed, or stopped when it was cancelled. One that the app's closing ended
   * waits for the next start instead. One that no engine took, because all of them stopped too often, waits too, and the
   * queue is paused: every other item would only fail like it.
   */
  private async fail(job: EarlyJob, error: unknown): Promise<void> {
    let partPath = job.part;
    if (partPath && (await this.removeParts(job.row, partPath)) === "gone") partPath = null;
    const none = { partPath, targetPath: null, sha256: null };
    if (this.leaving && !job.running.cancelled) {
      await this.lastWrite(job.row, { status: "waiting", message: null, startedAt: null, finishedAt: null, ...none });
      return;
    }
    const stopped = job.signal.aborted || (error instanceof RetouchError && error.code === "cancelled");
    if (!stopped && error instanceof RetouchError && error.code === "engine_failed" && this.pool.keepsStopping) {
      this.pauseSaying(ENGINES_KEEP_STOPPING);
      await this.lastWrite(job.row, { status: "waiting", message: null, startedAt: null, finishedAt: null, ...none });
      return;
    }
    if (!stopped && !(error instanceof RetouchError)) this.log("An export failed:", error);
    const message = stopped ? CANCELLED
      : error instanceof RetouchError || error instanceof UrxmError ? error.message
      : errorCode(error) === "ENOSPC" ? noSpace(job.folder)
      : GENERIC;
    await this.lastWrite(job.row, { status: stopped ? "stopped" : "failed", message, finishedAt: now(), ...none });
  }

  /**
   * Writes how the item ended on its row. Never throws: from here on a finished file is never lost sight of, or made
   * again. A write that fails is made again a little later, and at last kept for `settleStuck`.
   */
  private async lastWrite(row: ExportRow, change: ExportChange): Promise<void> {
    const write = () => {
      // The next Save back knows Lightroom's copy as its own.
      if (row.kind === "save-back" && change.status === "done") this.library.updatePhoto(row.photoId, { savedBackSha256: change.sha256 });
      this.change(row.id, change);
    };
    for (const wait of [...WRITE_AGAIN, null]) {
      try {
        write();
        return;
      } catch (error) {
        if (wait !== null) {
          await new Promise((resolve) => setTimeout(resolve, wait));
          continue;
        }
        this.log("How an export ended could not be saved yet:", error);
        this.unwritten.set(row.id, write);
      }
    }
  }

  // ---------------------------------------------------------------- files

  /** Where the item's file goes: the template's chosen folder, else beside the photo (Lightroom's folder for Save back). */
  private folderOf(row: ExportRow, photo: PhotoRow): string {
    const folder = row.kind === "export" ? row.template?.folder : undefined;
    return folder?.mode === "chosen" ? folder.path : dirname(photo.path);
  }

  /** Files on disk and every photo in the library: with the names of this batch and of the running items, the one name rule. */
  private async isTaken(path: string): Promise<boolean> {
    return this.library.photosAtPath(path).length > 0 || (await onDisk(path));
  }

  /**
   * Deletes the item's part file and, for a .urxm export, the encrypted part made from it. "gone" when both are gone.
   * They are looked for in the folder of the recorded path. An export beside its photo is also looked for in the folder
   * the photo is in now: the photo's folder may have been moved with its files, or its drive be back under another letter.
   * When a folder they may be in is not there (a drive not plugged in), the plain TIFF may still exist: that folder is
   * returned as `away`, so the row keeps the path.
   */
  private async removeParts(row: ExportRow, part: string): Promise<PartsLeft> {
    if (row.template?.fileType !== "urxm") return (await this.removePart(part)) ? "gone" : "left";
    const recorded = dirname(part);
    const photo = row.template.folder.mode === "chosen" ? null : this.library.photo(row.photoId);
    const beside = photo && dirname(photo.path) !== recorded ? dirname(photo.path) : null;
    const inRecorded = await this.removePartsIn(recorded, part);
    const inBeside = beside === null ? null : await this.removePartsIn(beside, part);
    if (inRecorded === "left" || inBeside === "left") return "left";
    let away: string | null = null;
    if (inRecorded === "away") {
      // Finding none beside the photo proves nothing: the photo may be a copy, and the parts on the drive that is away.
      if (inBeside !== "deleted") away = recorded;
    } else if (inBeside === "away" && inRecorded !== "deleted") {
      // The recorded folder held none, so the parts may have moved with the photo.
      away = beside;
    }
    if (away === null) return "gone";
    this.log("A folder that may hold part files of a .urxm export is not there, so their path is kept for the next try:", away, part);
    return { away };
  }

  /**
   * Deletes a .urxm export's own part files, by their exact names, from one folder. "deleted" when it held some, "none"
   * when it held none, "left" when one could not be deleted, "away" when the folder is not there or went away meanwhile.
   */
  private async removePartsIn(folder: string, part: string): Promise<"deleted" | "none" | "left" | "away"> {
    if (!(await onDisk(folder))) return "away";
    let names: string[] = [];
    let left = false;
    try {
      names = (await fs.readdir(folder)).filter((name) => name === basename(part) || isUrxmPartOf(part, name));
    } catch (error) {
      if (!isGone(error)) {
        this.log("Could not look for the part files of a .urxm export:", error);
        left = true;
      }
    }
    // The recorded name is tried also when the folder could not be listed.
    for (const name of new Set([basename(part), ...names])) {
      if (!(await this.removePart(join(folder, name)))) left = true;
    }
    // In a folder that is not there, every file looks deleted.
    if (!(await onDisk(folder))) return "away";
    if (left) return "left";
    return names.length > 0 ? "deleted" : "none";
  }

  /** Deletes a part file of ours, and nothing else. True when it is gone. */
  private async removePart(part: string): Promise<boolean> {
    if (!PART_NAME.test(basename(part))) {
      this.log("Not deleting a file that is not a part file of an export:", part);
      return false;
    }
    try {
      await fs.unlink(part);
      return true;
    } catch (error) {
      if (isGone(error)) return true;
      this.log("Could not delete a part file:", error);
      return false;
    }
  }

  // ---------------------------------------------------------------- rows

  private change(exportId: string, change: ExportChange): void {
    this.library.updateExport(exportId, change);
    this.changed(exportId);
  }

  private changed(exportId: string): void {
    this.changes.note(exportId);
    try {
      this.onChange(exportId);
    } catch (error) {
      this.log("Could not report a change to the export queue:", error);
    }
  }
}
