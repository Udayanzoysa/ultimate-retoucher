import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import type { DevelopResult, EngineLike, IngestResult, InspectRawResult, NeutralPointResult, RequestOptions } from "./engine.ts";
import { RetouchError } from "./errors.ts";
import { rawOf, type Library, type PhotoRow } from "./library.ts";
import { freezeRaw, rawWorkspaceOf } from "./raw-workspace.ts";
import { recordFits, WORKING_COPY } from "./sources.ts";
import { urxmKey } from "./urxm-key.ts";
import { CACHE_FULL, dropEach, dropOpened, openUrxmPhoto } from "./urxm-open.ts";
import { URXM_EXTENSION, UrxmError } from "./urxm.ts";
import { isRaw, PHOTO_EXTENSIONS, RAW_EXTENSIONS } from "../shared/file-types.ts";
import { framingOf, hasRawCrop, sameFraming } from "../shared/raw-stage-c.ts";
import { readRetouch } from "../shared/retouch.ts";
import {
  DEFAULT_RECIPE, NOTHING_REPORTED, parseRaw, parseRecipe, parseUpgradeExposure, parseWb, parseWbValue, sameRecipe, sameWhiteBalance,
  type RawRecipe, type RawSettings, type WbValue,
} from "../shared/raw.ts";

export { PHOTO_EXTENSIONS, RAW_EXTENSIONS };

export type Refusal = { name: string; message: string };

const PSB_MESSAGE = "Large Document Format (PSB) files are not supported. Save as PSD or TIFF.";
const OTHER_MESSAGE = "Ultimate Retoucher can’t open this kind of file.";
const GENERIC = "Something went wrong. Please try again.";
const MISSING_MESSAGE = "The original isn’t where it was. Use Find… to show where it is now.";

/** Errors that refuse the photo: the engine looked at the file and said no, or a .urxm has no room to be decrypted. */
const REFUSALS = new Set(["cache_full", "refused", "failed", "bad_request", "raw_unsupported", "raw_corrupt"]);
/** Lifecycle errors: the engine did not get to answer, so the photo stays as it is and is tried again later. */
const ENGINE_LIFECYCLE = new Set(["engine_stopped", "engine_failed", "cancelled"]);

/** What a .urxm photo says when it was refused only because the build had no key. */
const NO_KEY_MESSAGE = new UrxmError("no-key").message;

const UNREADABLE_MESSAGE = "This file can’t be read right now. Close it in other apps, then open the session again.";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function classify(path: string): "photo" | "psb" | "other" {
  const extension = extname(path).toLowerCase();
  if (PHOTO_EXTENSIONS.includes(extension)) return "photo";
  if (extension === ".psb") return "psb";
  return "other";
}

/** The refusal for a file that is not a photo, or null for a photo. `other` is only refused when asked for by name. */
function refusalFor(path: string, includeOther: boolean): Refusal | null {
  const kind = classify(path);
  const name = basename(path);
  if (kind === "psb") return { name, message: PSB_MESSAGE };
  if (kind === "other" && includeOther) return { name, message: OTHER_MESSAGE };
  return null;
}

/** The refusals for the files among the paths that are not photos. */
export function refusalsFor(paths: string[]): Refusal[] {
  const refused: Refusal[] = [];
  for (const path of paths) {
    const refusal = refusalFor(path, true);
    if (refusal) refused.push(refusal);
  }
  return refused;
}

/** The files of one folder, top level only, in natural order. Hidden files and sidecars such as `.xmp` are skipped. */
export async function listFolder(folder: string): Promise<{ photos: string[]; refused: Refusal[] }> {
  const entries = await readdir(folder, { withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort((a, b) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0));
  const photos: string[] = [];
  const refused: Refusal[] = [];
  for (const name of names) {
    if (classify(name) === "photo") photos.push(join(folder, name));
    else {
      const refusal = refusalFor(name, false);
      if (refusal) refused.push(refusal);
    }
  }
  return { photos, refused };
}

export async function sha256Of(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

function isGone(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** The file's size and whole-millisecond modified time, or null when it is not there. */
async function statFile(path: string): Promise<{ size: number; mtimeMs: number } | null> {
  try {
    const s = await stat(path);
    return { size: s.size, mtimeMs: Math.floor(s.mtimeMs) };
  } catch (error) {
    if (isGone(error)) return null;
    throw error;
  }
}

/** What a develop was sent with: its answer counts only while both are still the photo's. */
type Sent = { recipe: RawRecipe; sha256: string | null };

/** What a develop reports beside its files, checked: a number that is missing or out of range is not known. */
function reportedOf(result: DevelopResult): Pick<RawSettings, "wb" | "asShot" | "upgradeExposure" | "profileFallback" | "opticsStatus"> {
  return {
    wb: parseWb(result.wb), asShot: parseWbValue(result.asShot), upgradeExposure: parseUpgradeExposure(result.upgrade?.exposure),
    profileFallback: result.profileFallback === true,
    ...(typeof result.opticsStatus === "string" ? { opticsStatus: result.opticsStatus } : {}),
  };
}

export class Importer {
  private readonly library: Library;
  private readonly engine: EngineLike;
  private readonly cacheDir: string;
  /** Called with the photo id after each change to a photo row. */
  private readonly onChange: (photoId: string) => void;
  /** Called with the photo id after each develop that succeeded (the working copy was written or reused). */
  private readonly onDeveloped: ((photoId: string) => void) | undefined;
  private readonly urxmKey: () => Buffer | null;
  private readonly onUrxmUsed: (photoId: string) => void | Promise<void>;
  private readonly log: (...args: unknown[]) => void;
  /** The develop of each RAW photo in flight or waiting: a newer one aborts it and runs once `done` settles. `done` never rejects. */
  private readonly developing = new Map<string, { controller: AbortController; done: Promise<void>; priority: "now" | "background" }>();
  /** The RAW photos a session check queued to develop again, because the last run ended before they were developed. */
  private readonly resuming = new Set<string>();
  /** The RAW photos whose missing numbers are being asked for. */
  private readonly asking = new Set<string>();
  /** The photo open in the window, of any format (one still being read has none yet): only its own develops are kept in the engine's memory. */
  private openPhoto: string | null = null;

  constructor(o: {
    library: Library; engine: EngineLike; cacheDir: string; onChange: (photoId: string) => void; onDeveloped?: (photoId: string) => void;
    /** The .urxm key, or null when this build has none (a .urxm photo is then refused). This build's own key by default. */
    urxmKey?: () => Buffer | null;
    /** Called with the photo id before a .urxm photo's decrypted TIFF is used, and waited for. */
    onUrxmUsed?: (photoId: string) => void | Promise<void>;
    log?: (...args: unknown[]) => void;
  }) {
    this.library = o.library;
    this.engine = o.engine;
    this.cacheDir = o.cacheDir;
    this.onChange = o.onChange;
    this.onDeveloped = o.onDeveloped;
    this.urxmKey = o.urxmKey ?? urxmKey;
    this.onUrxmUsed = o.onUrxmUsed ?? (() => undefined);
    this.log = o.log ?? ((...args) => console.error(...args));
  }

  private changeRaw(photoId: string, raw: RawSettings): void {
    this.library.setRaw(photoId, raw);
    this.onChange(photoId);
  }

  private change(photoId: string, change: Parameters<Library["updatePhoto"]>[1]): void {
    this.library.updatePhoto(photoId, change);
    this.onChange(photoId);
  }

  /**
   * Adds the photos to a session as `reading` rows, without reading them. Files that are not photos are refused by
   * name. `fresh` holds the new photo ids in path order; `already` the names of photos the session had.
   */
  register(sessionId: string, paths: string[]): { fresh: string[]; already: string[]; refused: Refusal[] } {
    const refused: Refusal[] = [];
    const already: string[] = [];
    const known = new Set(this.library.photos(sessionId).map((p) => p.id));
    const fresh: string[] = [];
    for (const path of paths) {
      const refusal = refusalFor(path, true);
      if (refusal) {
        refused.push(refusal);
        continue;
      }
      const row = this.library.addPhoto(sessionId, path, basename(path));
      if (known.has(row.id)) {
        already.push(basename(path));
        continue;
      }
      known.add(row.id);
      fresh.push(row.id);
      this.onChange(row.id);
    }
    return { fresh, already, refused };
  }

  /** Reads each photo in order, then develops the RAW ones in the same order, so every row is there at import speed. */
  async readAll(photoIds: string[]): Promise<void> {
    const later: string[] = [];
    for (const id of photoIds) if (await this.ingestPhoto(id, { develop: false })) later.push(id);
    // One opened meanwhile was moved to the front and is not developed again.
    for (const id of later) if (this.waitsForDevelop(id)) await this.develop(id, "background");
  }

  /** A read RAW photo whose picture is not developed yet and that no develop is in flight or waiting for. */
  private waitsForDevelop(photoId: string): boolean {
    const photo = this.library.photo(photoId);
    const raw = photo?.status === "ready" ? rawOf(photo) : null;
    return raw !== null && (raw.state === "provisional" || raw.state === "developing") && !this.developing.has(photoId);
  }

  /** Adds photos to a session, then reads each one in order. Files that are not photos are refused. */
  async add(sessionId: string, paths: string[]): Promise<{ added: number; refused: Refusal[] }> {
    const { fresh, refused } = this.register(sessionId, paths);
    await this.readAll(fresh);
    return { added: fresh.length, refused };
  }

  /**
   * Has the engine read the photo's file (the Lightroom snapshot when there is one) and stores what it found.
   * Settings are never touched, but for a RAW photo's `settings.raw`. True for a RAW photo that needs development; it
   * is developed here unless `options.develop` is false.
   */
  async ingestPhoto(photoId: string, options: { develop?: boolean } = {}): Promise<boolean> {
    let needsDevelop: boolean;
    try {
      needsDevelop = await this.read(photoId);
    } catch (error) {
      // A locked or unreadable file: leave the photo `reading` so the next check tries it again, and go on.
      this.log("A photo could not be read:", error);
      this.change(photoId, { status: "reading", message: UNREADABLE_MESSAGE });
      return false;
    }
    if (needsDevelop && options.develop !== false) {
      await this.develop(photoId, this.library.photo(photoId)?.snapshotPath != null ? "now" : "background");
    }
    return needsDevelop;
  }

  /** A Lightroom photo with no snapshot yet: Lightroom's own file is never read. */
  private isUnsnapshotted(photo: PhotoRow): boolean {
    return photo.snapshotPath === null && this.library.session(photo.sessionId)?.kind === "lightroom";
  }

  /** Reads the photo's file; true when it is a RAW photo that was read and needs development. */
  private async read(photoId: string): Promise<boolean> {
    const photo = this.library.photo(photoId);
    if (!photo) return false;
    if (this.isUnsnapshotted(photo)) return false;
    const source = photo.snapshotPath ?? photo.path;
    const file = await statFile(source);
    if (!file) {
      this.change(photoId, { status: "missing", message: MISSING_MESSAGE });
      return false;
    }
    const isUrxm = source.toLowerCase().endsWith(URXM_EXTENSION);
    let opened: Awaited<ReturnType<typeof openUrxmPhoto>> | null = null;
    const refuse = async (error: Error) => {
      // No plaintext of a refused .urxm stays, nor its pictures, also when an earlier read made them. When one cannot be
      // deleted this throws: the photo is left `reading` and tried again.
      if (isUrxm) {
        const folder = join(this.cacheDir, photoId);
        await dropEach([() => dropOpened(folder), ...["screen.jpg", "thumb.jpg"].map((name) => () => rm(join(folder, name), { force: true }))]);
      }
      this.change(photoId, { status: "refused", message: error.message, size: file.size, mtimeMs: file.mtimeMs });
      return false;
    };
    const raw = isRaw(source);
    let result: IngestResult | InspectRawResult;
    try {
      // The engine cannot read a .urxm: it gets the TIFF inside, decrypted into the photo's cache folder.
      if (isUrxm) opened = await openUrxmPhoto(photo, { cacheDir: this.cacheDir, urxmKey: this.urxmKey, onUrxmUsed: this.onUrxmUsed });
      result = await this.engine.request<IngestResult | InspectRawResult>(
        raw ? "inspectRaw" : "ingest",
        { path: opened?.path ?? source, cacheDir: join(this.cacheDir, photoId) },
        // A Lightroom photo is read at once: the customer has just sent it and waits for it in the window.
        { priority: photo.snapshotPath !== null ? "now" : "background" },
      );
    } catch (error) {
      if (error instanceof UrxmError || (error instanceof RetouchError && REFUSALS.has(error.code))) return await refuse(error);
      if (error instanceof RetouchError && ENGINE_LIFECYCLE.has(error.code)) return false;
      throw error;
    }
    if (opened) {
      const { width, height, bits } = opened.header;
      if (result.width !== width || result.height !== height || result.bits !== bits) return await refuse(new UrxmError("damaged"));
      // Never "tiff": Save back must not take it. The hash is that of the .urxm file, which is what the photo is known by.
      this.change(photoId, {
        status: "ready", message: null, format: "urxm", width, height, bits, profile: result.profile,
        sha256: await sha256Of(source), size: file.size, mtimeMs: file.mtimeMs,
      });
      return false;
    }
    let newer = false;
    if (raw && result.format === "raw") {
      // The recipe the customer chose is kept, read again now: one set while the engine read the file wins. The rest comes
      // from this file. The key is null until it is developed.
      const now = this.library.photo(photoId);
      if (!now) return false;
      const before = parseRaw(now.settings.raw);
      // A recipe this version can't read is never written over by itself: the photo stays as it is.
      newer = before?.newer === true;
      if (!newer) {
        const raw: RawSettings = {
          ...NOTHING_REPORTED, v1: before?.v1 ?? null, recipe: before?.recipe ?? DEFAULT_RECIPE, recipeKey: null, camera: result.camera,
          profiles: result.profiles, state: result.provisional ? "provisional" : "developing", message: null,
        };
        this.library.updatePhoto(photoId, { settings: {
          ...now.settings, raw,
          ...(!before ? { rawWorkspace: { editing: true, applied: null } } : {}),
        } });
      }
    }
    this.change(photoId, {
      status: "ready",
      message: null,
      format: result.format,
      width: result.width,
      height: result.height,
      bits: result.bits,
      profile: result.profile,
      sha256: result.sha256,
      size: result.size,
      mtimeMs: file.mtimeMs,
    });
    return raw && result.format === "raw" && !newer;
  }

  /**
   * Develops a RAW photo with its stored recipe. One develop at a time per photo: a newer one drops the one waiting
   * (one the engine began finishes unheard) and runs after it settles. A photo whose recipe this version can't read is
   * not developed. Never rejects.
   */
  develop(photoId: string, priority: "now" | "background"): Promise<void> {
    const photo = this.library.photo(photoId);
    const raw = photo?.status === "ready" ? rawOf(photo) : null;
    if (!raw || raw.newer) return Promise.resolve();
    this.changeRaw(photoId, { ...raw, state: raw.state === "provisional" ? "provisional" : "developing", message: null });
    const previous = this.developing.get(photoId);
    previous?.controller.abort();
    const controller = new AbortController();
    const done = (async () => {
      if (previous) await previous.done;
      try {
        await this.runDevelop(photoId, priority, controller.signal);
      } catch (error) {
        // The library could not be read or written: logged, and the next develop of this photo still runs.
        this.log("A RAW photo could not be developed:", error);
      }
    })();
    const entry = { controller, done, priority };
    this.developing.set(photoId, entry);
    void done.then(() => {
      if (this.developing.get(photoId) === entry) this.developing.delete(photoId);
    }, () => undefined);
    return done;
  }

  private async runDevelop(photoId: string, priority: "now" | "background", signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    const photo = this.library.photo(photoId);
    const raw = photo?.status === "ready" ? rawOf(photo) : null;
    if (!photo || !raw || raw.newer) return;
    const sent = { recipe: raw.recipe, sha256: photo.sha256 };
    try {
      this.keepDevelop(photoId, sent, await this.askDevelop(photo, sent, { priority, signal, dropOnly: true }));
    } catch (error) {
      if (error instanceof RetouchError && error.code === "cancelled") return;
      if (!(error instanceof RetouchError)) this.log("A RAW photo could not be developed:", error);
      const current = this.current(photoId, sent);
      if (!current) return;
      this.changeRaw(photoId, { ...current, state: "failed", message: error instanceof Error ? error.message : String(error) });
    }
  }

  /**
   * The photo open in the window now (null: none). When a RAW photo stops being the open one the engine drops what it
   * keeps of it in memory: about half a gigabyte. The format is looked at when the photo is left, not when it is opened:
   * one opened while it was still being read is a RAW photo only later. One whose row is gone may have been one.
   */
  showing(photoId: string | null): void {
    const left = this.openPhoto;
    this.openPhoto = photoId;
    if (left === null || left === photoId) return;
    const photo = this.library.photo(left);
    if (photo && photo.format !== "raw") return;
    this.engine.request("forgetRaw", {}, { priority: "now" }).catch((error: unknown) => this.log("The engine could not forget a RAW photo:", error));
  }

  /**
   * Asks the engine for a develop. The open photo's own, at priority now, is kept in the engine's memory, so its next
   * change is quick; an import, a resumed photo and an export never are. It must answer with the recipe it was sent: an
   * answer for another one is a fault of the app or the engine, and nothing of it is kept.
   */
  private async askDevelop(photo: PhotoRow, sent: Sent, options: RequestOptions): Promise<DevelopResult> {
    const result = await this.engine.request<DevelopResult>(
      "develop",
      {
        path: photo.snapshotPath ?? photo.path, cacheDir: join(this.cacheDir, photo.id), recipe: sent.recipe,
        ...(options.priority === "now" && photo.id === this.openPhoto ? { keep: true } : {}),
      },
      options,
    );
    const answered = parseRecipe(result.recipe);
    if (!answered || !sameRecipe(answered, sent.recipe)) {
      this.log("The engine developed another recipe than the one it was sent:", sent.recipe, result.recipe);
      throw new RetouchError("unexpected", GENERIC);
    }
    return result;
  }

  /** Stores what a develop made and reported, when the photo is still the one it was sent for. The recipe stays the one sent. */
  private keepDevelop(photoId: string, sent: Sent, result: DevelopResult): void {
    const current = this.current(photoId, sent);
    const photo = this.library.photo(photoId);
    if (!current || !photo) return;
    const raw: RawSettings = {
      ...current, ...reportedOf(result), recipeKey: result.recipeKey, camera: result.camera, profiles: result.profiles, state: "ready", message: null,
    };
    this.change(photoId, { width: result.width, height: result.height, settings: { ...photo.settings, raw } });
    this.onDeveloped?.(photoId);
  }

  /** The photo's RAW settings when its file and stored recipe are still what a develop was sent with, else null (the reply is stale). */
  private current(photoId: string, sent: Sent): RawSettings | null {
    const photo = this.library.photo(photoId);
    const raw = photo ? rawOf(photo) : null;
    if (!photo || !raw || photo.sha256 !== sent.sha256 || !sameRecipe(raw.recipe, sent.recipe)) return null;
    return raw;
  }

  /**
   * Stores a new recipe for a RAW photo and develops it at once; the recipe it has already is developed again (Try
   * again). What the engine reported is kept only as far as it is still right, and the version 1 recipe that the first
   * version 2 one replaces is kept beside it. False when the photo is not a RAW photo, and for any change but Reset all
   * of a recipe this version can't read.
   */
  setRecipe(photoId: string, recipe: RawRecipe): boolean {
    const photo = this.library.photo(photoId);
    const raw = photo ? rawOf(photo) : null;
    if (!photo || !raw || (raw.newer && !sameRecipe(recipe, DEFAULT_RECIPE))) return false;
    if (!sameFraming(raw.recipe, recipe)) {
      const { settings, newer } = readRetouch(photo.settings.retouch);
      if (newer || settings.heal.hand.length || settings.fabric.marks.length || settings.volume.mask) {
        throw new RetouchError("invalid", "Clear hand Heal spots, Fabric marks and the painted Volume mask before changing RAW framing.");
      }
    }
    this.changeRaw(photoId, {
      ...raw, recipe, state: raw.state === "provisional" ? "provisional" : "developing", message: null, newer: false,
      wb: sameWhiteBalance(raw.recipe, recipe) ? raw.wb : null,
      upgradeExposure: sameRecipe(raw.recipe, recipe) ? raw.upgradeExposure : null,
      profileFallback: raw.profileFallback && raw.recipe.profile === recipe.profile,
      v1: raw.recipe.v === 1 && recipe.v === 2 ? raw.recipe : raw.v1,
    });
    void this.develop(photoId, "now");
    return true;
  }

  /** Stop using Retoucher tools before the renderer lets a new RAW draft be edited. */
  beginRawWorkspace(photoId: string): void {
    const photo = this.library.photo(photoId);
    const raw = photo ? rawOf(photo) : null;
    if (!photo || !raw) throw new RetouchError("invalid", "Choose a Camera RAW photo.");
    const workspace = rawWorkspaceOf(photo);
    if (workspace?.editing) return;
    this.change(photoId, { settings: { ...photo.settings, rawWorkspace: {
      editing: true, applied: workspace ? workspace.applied : freezeRaw(raw),
    } } });
  }

  /** Commit the developed draft, or restore the prior applied recipe before leaving Camera RAW. */
  async finishRawWorkspace(photoId: string, discard: boolean): Promise<void> {
    const photo = this.library.photo(photoId);
    const raw = photo ? rawOf(photo) : null;
    const workspace = photo && rawWorkspaceOf(photo);
    if (!photo || !raw || !workspace?.editing || (discard && !workspace.applied)) {
      throw new RetouchError("invalid", "This photo has no Camera RAW draft to finish.");
    }
    const recipe = discard ? workspace.applied!.recipe : raw.recipe;
    if (discard && (!sameRecipe(recipe, raw.recipe) || raw.state === "failed")) {
      // The prior recipe was already accepted with these marks. Restoring it is safe even if a draft changed framing.
      this.changeRaw(photoId, { ...raw, recipe, state: "developing", message: null, wb: null, newer: false });
    }
    await this.ensureDeveloped(photoId);
    const latest = this.library.photo(photoId);
    const developed = latest ? rawOf(latest) : null;
    if (!latest || latest.sha256 !== photo.sha256 || !developed || developed.newer || developed.state !== "ready"
        || !sameRecipe(developed.recipe, recipe) || !developed.recipeKey) {
      throw new RetouchError("failed", developed?.message ?? "Camera RAW couldn’t finish this photo. Try again.");
    }
    this.change(photoId, { settings: { ...latest.settings, rawWorkspace: { editing: false, applied: freezeRaw(developed) } } });
  }

  /**
   * The white balance that makes a point of the developed picture neutral (0..1 from the left and from the top edge).
   * Nothing is stored. The engine's refusal of the point is passed on in its own words; a file that is gone is refused here.
   */
  async neutralPoint(photoId: string, x: number, y: number): Promise<WbValue> {
    const photo = this.library.photo(photoId);
    const raw = photo?.status === "ready" ? rawOf(photo) : null;
    if (!photo || !raw || raw.newer) throw new RetouchError("invalid", "That request isn’t valid.");
    if (Object.keys(framingOf(raw.recipe)).length) {
      throw new RetouchError("invalid", "Set white balance before applying RAW framing or lens alignment.");
    }
    const path = photo.snapshotPath ?? photo.path;
    const gone = (await statFile(path).catch(() => undefined)) === null; // when it cannot be told, the engine tries
    if (gone) throw new RetouchError("missing", MISSING_MESSAGE);
    const result = await this.engine.request<NeutralPointResult>("neutralPoint", { path, x, y }, { priority: "now" });
    const found = parseWbValue(result);
    if (!found) throw new Error("The engine answered a neutral point with no white balance.");
    return found;
  }

  /**
   * Develops a RAW photo at once when it is opened and its picture is not the developed one: one waiting for its
   * development (left by an import, or by the last run if it ended first) is moved to the front; a working copy that is
   * missing or is not the one its recipe key names is developed again. The check is synchronous, so the row says
   * `developing` before this returns and the tools opened next wait for the copy instead of failing on a gone one.
   * A photo with its right copy, developed by an older app or engine, may lack the numbers the controls show: the engine
   * is asked for them quietly.
   */
  ensureDeveloped(photoId: string): Promise<void> {
    try {
      const photo = this.library.photo(photoId);
      const raw = photo ? rawOf(photo) : null;
      if (!photo || !raw || raw.newer) return Promise.resolve();
      if (raw.state === "provisional" || raw.state === "developing") {
        const entry = this.developing.get(photoId);
        return entry?.priority === "now" ? entry.done : this.develop(photoId, "now");
      }
      if (!(raw.state === "ready" || (raw.state === "failed" && raw.recipeKey !== null))) return Promise.resolve();
      if (!this.workingCopyFresh(photoId, raw.recipeKey) ||
          hasRawCrop(raw.recipe) && !existsSync(join(this.cacheDir, photoId, "crop.jpg"))) return this.develop(photoId, "now");
      if (raw.state === "ready" && (!raw.wb || !raw.asShot || (raw.recipe.v === 1 && raw.upgradeExposure === null))) void this.askNumbers(photo, raw);
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(error);
    }
  }

  /**
   * One develop with the stored recipe, only for the numbers it reports: the engine answers from the working copy that is
   * there. The state stays `ready`, so nothing says "Developing…" and the tools are not started again. A failure is only
   * logged: the next opening asks again. Never rejects.
   */
  private async askNumbers(photo: PhotoRow, raw: RawSettings): Promise<void> {
    if (this.asking.has(photo.id)) return;
    this.asking.add(photo.id);
    const sent = { recipe: raw.recipe, sha256: photo.sha256 };
    try {
      const result = await this.askDevelop(photo, sent, { priority: "now" });
      const current = this.current(photo.id, sent);
      if (!current) return;
      // The engine made the copy anew after all (its key has changed): that is a develop like any other.
      if (result.recipeKey !== current.recipeKey) this.keepDevelop(photo.id, sent, result);
      else this.changeRaw(photo.id, { ...current, ...reportedOf(result) });
    } catch (error) {
      this.log("The white balance of a RAW photo could not be read:", error);
    } finally {
      this.asking.delete(photo.id);
    }
  }

  /** Whether the photo's `developed.tif` is there, whole, and the one `developed.json` says was made for the recipe key. */
  private workingCopyFresh(photoId: string, recipeKey: string | null): boolean {
    const folder = join(this.cacheDir, photoId);
    try {
      const tif = statSync(join(folder, WORKING_COPY), { bigint: true });
      return recordFits(JSON.parse(readFileSync(join(folder, "developed.json"), "utf8")), recipeKey, tif.size, tif.mtimeNs);
    } catch {
      return false;
    }
  }

  /** Brings a session's photos in step with the files on disk. Lightroom photos are left alone. */
  async checkSession(sessionId: string): Promise<void> {
    for (const photo of this.library.photos(sessionId)) {
      if (this.isUnsnapshotted(photo)) continue;
      if (photo.snapshotPath !== null && photo.status !== "reading") continue;
      if (photo.snapshotPath !== null) {
        await this.ingestPhoto(photo.id);
        continue;
      }
      let file: { size: number; mtimeMs: number } | null;
      try {
        file = await statFile(photo.path);
      } catch {
        this.change(photo.id, { status: "reading", message: UNREADABLE_MESSAGE });
        continue;
      }
      if (!file) {
        if (photo.status !== "missing" || photo.message !== MISSING_MESSAGE) {
          this.change(photo.id, { status: "missing", message: MISSING_MESSAGE });
        }
        continue;
      }
      const changed = photo.size !== file.size || photo.mtimeMs !== file.mtimeMs;
      // Refused by a build without a key: read again once there is one.
      const keyCame = photo.status === "refused" && photo.message === NO_KEY_MESSAGE && this.urxmKey() !== null;
      // Refused for want of space for the decrypted file: there may be some now.
      const cacheWasFull = photo.status === "refused" && photo.message === CACHE_FULL;
      if (photo.status === "reading" || photo.status === "missing" || changed || keyCame || cacheWasFull) await this.ingestPhoto(photo.id);
    }
    // A RAW photo still waiting for its development was left by a run that ended first: it is developed again, in order,
    // without holding up the check. One opened meanwhile is moved to the front by `ensureDeveloped`.
    const left = this.library.photos(sessionId).map((p) => p.id).filter((id) => !this.resuming.has(id) && this.waitsForDevelop(id));
    if (left.length > 0) void this.resume(left);
  }

  private async resume(photoIds: string[]): Promise<void> {
    for (const id of photoIds) this.resuming.add(id);
    for (const id of photoIds) {
      try {
        if (this.waitsForDevelop(id)) await this.develop(id, "background");
      } catch (error) {
        this.log("A RAW photo could not be developed:", error);
      } finally {
        this.resuming.delete(id);
      }
    }
  }

  /** Points a photo at a new file, but only when it has the same content. */
  async relink(photoId: string, newPath: string): Promise<void> {
    const photo = this.library.photo(photoId);
    if (!photo) return;
    const file = await statFile(newPath);
    if (!file) throw new RetouchError("missing", MISSING_MESSAGE);
    if (photo.sha256 === null) {
      this.change(photoId, { path: newPath, name: basename(newPath) });
      await this.ingestPhoto(photoId);
      return;
    }
    if ((await sha256Of(newPath)) !== photo.sha256) {
      throw new RetouchError("not_same_photo", "That’s a different photo. Choose the same file.");
    }
    // A refused .urxm keeps its hash but not its pictures: the photo is ready only once they are made again.
    if (!["screen.jpg", "thumb.jpg"].every((name) => existsSync(join(this.cacheDir, photoId, name)))) {
      this.change(photoId, { path: newPath, name: basename(newPath) });
      await this.ingestPhoto(photoId);
      return;
    }
    this.change(photoId, {
      path: newPath,
      name: basename(newPath),
      size: file.size,
      mtimeMs: file.mtimeMs,
      status: "ready",
      message: null,
    });
  }
}
