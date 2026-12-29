import { randomUUID } from "node:crypto";
import { lstat, open, readFile, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { ChangeData, SkinMapName, SkinMaskStatus } from "../shared/contract.ts";
import { SKIN_WORDS, type SkinMaskSettings } from "../shared/skin-mask.ts";
import type { EngineLike } from "./engine.ts";
import { RetouchError } from "./errors.ts";
import { folderGone } from "./export-folder.ts";
import { idArg, invalidRequest } from "./ipc-args.ts";
import type { Library, PhotoRow } from "./library.ts";
import { awaitingDevelopment, screenOf, sourceOf } from "./sources.ts";
import { jpegSize } from "./tools.ts";
import { urxmKey } from "./urxm-key.ts";
import { openUrxmPhoto } from "./urxm-open.ts";
import { UrxmError } from "./urxm.ts";

/** The tools' message for a photo they could not be prepared for (tools.ts). */
const FAILED = "Couldn’t prepare this tool.";
const OWN_PHOTO = "That file is the photo itself. Choose another name.";
const BAD_NAME = "That name can’t be used. Choose a shorter one.";
const BEING_SAVED = "A mask is already being saved to that file. Choose another name.";
/** Same words as `toResult` uses for a failure that has no message of its own. */
const GENERIC = "Something went wrong. Please try again.";
/** The maps the engine makes, in the order it lists them, and how many values a pixel each has. */
const MAPS: Record<SkinMapName, number> = { skinScore: 4, skinCut: 1 };

/** A path as a name for comparing: Windows and the Mac ignore case. */
const nameOf = (path: string) => (process.platform === "linux" ? resolve(path) : resolve(path).toLowerCase());
const errorCode = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? "";

/** One of the two map names. */
export function skinMapArg(value: unknown): SkinMapName {
  if (typeof value !== "string" || !Object.hasOwn(MAPS, value)) throw invalidRequest();
  return value as SkinMapName;
}

/** The name the save dialog offers: the photo's name without its extension, then `_SkinMask.png`. */
export function skinMaskFileName(photoName: string): string {
  const dot = photoName.lastIndexOf(".");
  return `${dot > 0 ? photoName.slice(0, dot) : photoName}_SkinMask.png`;
}

/**
 * Where the mask goes for the path chosen in the save dialog: always a name that ends in `.png`, so a mask never lies in
 * a file named like a photo. The dialog asked about replacing the name it was given, not one with `.png` added: that one
 * is refused when it is taken.
 */
export async function maskTarget(chosen: string): Promise<{ target: string } | { error: string }> {
  if (/\.png$/i.test(chosen)) return { target: chosen };
  const target = `${chosen}.png`;
  const taken = await lstat(target).then(() => true, () => false);
  return taken ? { error: `There is already a file named “${basename(target)}”. Choose another name.` } : { target };
}

/** Whether two paths lead to one file: by name (Windows and the Mac ignore case), else by the file itself (another drive letter, a link). */
async function sameFile(a: string, b: string): Promise<boolean> {
  if (nameOf(a) === nameOf(b)) return true;
  try {
    const [x, y] = await Promise.all([stat(a, { bigint: true }), stat(b, { bigint: true })]);
    return x.ino !== 0n && x.ino === y.ino && x.dev === y.dev; // some network drives give no file number
  } catch {
    return false; // one of them isn't there
  }
}

export type SkinMaskPrepOptions = {
  library: Library;
  /** The view engine, as for the tools. */
  engine: EngineLike;
  cacheDir: string;
  /** The .urxm key, or null when this build has none (a .urxm photo then fails). This build's own key by default. */
  urxmKey?: () => Buffer | null;
  /** Called with the photo id before a .urxm photo's decrypted TIFF is used, and waited for. */
  onUrxmUsed?: (photoId: string) => void | Promise<void>;
  log?: (...args: unknown[]) => void;
  /** Removes a part file (a test gives its own). */
  remove?: (path: string) => Promise<void>;
  /** How long to wait before removing a part file the second time, in milliseconds. */
  retryWaitMs?: number;
};

/**
 * Skin Mask in the main process: asks the view engine for the open photo's skin maps, hands them to the window, and
 * saves the mask as a PNG. It never changes the photo. One photo's maps are asked for at a time.
 */
export class SkinMaskPrep {
  private readonly o: Required<SkinMaskPrepOptions>;
  /** The request being waited for: a newer one, or another photo on screen, aborts it. */
  private cur: { photoId: string; controller: AbortController } | null = null;
  /** The part files of the saves being made now. */
  private readonly parts = new Set<string>();
  /** The targets of the saves being made now, as names to compare. */
  private readonly targets = new Set<string>();

  constructor(options: SkinMaskPrepOptions) {
    this.o = { urxmKey, onUrxmUsed: () => undefined, log: (...args) => console.error(...args), remove: (path) => rm(path, { force: true }), retryWaitMs: 250, ...options };
  }

  /**
   * Finds the skin of a photo. `ready`: its maps can be read (`data`), at the screen copy's size. `stale`: a newer
   * `open` (or `showing`) replaced this one, or the photo's row changed or went away meanwhile; it says so at once and
   * the engine drops the request while it waits, or lets it finish unheard. `working`: the photo is still being read, so
   * there is no screen copy yet and nothing is asked. Asking again is also how a failure is tried again.
   */
  async open(photoId: string): Promise<SkinMaskStatus> {
    const photo = this.o.library.photo(photoId);
    if (!photo) throw invalidRequest();
    this.cur?.controller.abort();
    const cur = { photoId, controller: new AbortController() };
    this.cur = cur;
    try {
      return await this.find(photo, cur.controller.signal);
    } finally {
      if (this.cur === cur) this.cur = null;
    }
  }

  /** The window shows this photo now, or none: a request for another photo is dropped. */
  showing(photoId: string | null): void {
    if (this.cur && this.cur.photoId !== photoId) this.cur.controller.abort();
  }

  /** One skin map of a photo, as the engine wrote it, or null when there is none that can be used. */
  async data(photoId: string, name: SkinMapName): Promise<ChangeData | null> {
    const id = idArg(photoId);
    const map = skinMapArg(name);
    if (!this.o.library.photo(id)) throw invalidRequest();
    const base = join(this.o.cacheDir, id, "retouch", `skin-${map}`);
    try {
      const meta = JSON.parse(await readFile(`${base}.json`, "utf8")) as { width?: unknown; height?: unknown; channels?: unknown } | null;
      const bytes = await readFile(`${base}.f16`);
      const side = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1;
      const { width, height } = meta ?? {};
      const channels = MAPS[map];
      if (!side(width) || !side(height) || meta?.channels !== channels || bytes.length !== width * height * channels * 2) {
        throw new Error(`${map} is not whole`);
      }
      return { width, height, channels, data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
    } catch (error) {
      if (errorCode(error) !== "ENOENT") this.o.log("A skin map could not be read:", error);
      return null;
    }
  }

  /**
   * Saves the photo's mask at full size to `target`, the path the customer chose (a file there is replaced, as the save
   * dialog asked). The engine writes a part file beside it, which then gets the name. The photo itself is never written
   * over. `error` is the reason only, in plain words; then no part file is left and `target` is as it was.
   */
  async save(photoId: string, settings: SkinMaskSettings, target: string): Promise<{ saved: string } | { error: string }> {
    const photo = this.o.library.photo(photoId);
    if (!photo) throw invalidRequest();
    // Two saves to one new file would end with the last rename winning, both saying they saved: the second is refused.
    const key = nameOf(target);
    if (this.targets.has(key)) return { error: BEING_SAVED };
    this.targets.add(key);
    try {
      return await this.write(photo, settings, target);
    } finally {
      this.targets.delete(key);
    }
  }

  private async write(photo: PhotoRow, settings: SkinMaskSettings, target: string): Promise<{ saved: string } | { error: string }> {
    for (const own of [photo.path, sourceOf(photo, this.o.cacheDir)]) {
      if (await sameFile(target, own)) return { error: OWN_PHOTO };
    }
    const part = join(dirname(target), `.${basename(target)}.${randomUUID()}.part`);
    this.parts.add(part);
    try {
      // On Windows only a write tells whether the folder can be written in: asked before the engine's long work.
      await (await open(part, "wx")).close();
      await rm(part);
      await this.o.engine.request(
        "skinMaskSave", { source: await this.source(photo), cacheDir: join(this.o.cacheDir, photo.id), settings, part }, { priority: "now" },
      );
      await rename(part, target);
      return { saved: target };
    } catch (error) {
      await this.discard(part);
      return { error: await this.reason(error, target) };
    } finally {
      this.parts.delete(part);
    }
  }

  /** When the app quits, after the engine has stopped: removes the part files of saves that will not finish. */
  async discardParts(): Promise<void> {
    await Promise.all([...this.parts].map((part) => this.discard(part)));
  }

  private async find(photo: PhotoRow, signal: AbortSignal): Promise<SkinMaskStatus> {
    const photoId = photo.id;
    const failed = (...why: unknown[]): SkinMaskStatus => {
      this.o.log("The skin could not be found:", ...why);
      return { photoId, state: "failed", message: FAILED };
    };
    const stale = () => {
      if (signal.aborted) return true;
      const now = this.o.library.photo(photoId);
      return !now || this.madeFrom(now) !== this.madeFrom(photo);
    };
    if (photo.status === "reading" && photo.message === null) return { photoId, state: "working" };
    if (awaitingDevelopment(photo)) return { photoId, state: "working" };
    if (photo.status !== "ready") return failed(`the photo is ${photo.status}`);
    try {
      const dir = join(this.o.cacheDir, photoId);
      const { width, height } = await jpegSize(join(dir, "screen.jpg"));
      if (stale()) return { photoId, state: "stale" };
      const dropped = new Promise<null>((done) => signal.addEventListener("abort", () => done(null), { once: true }));
      const asked = this.source(photo).then((source) => {
        if (signal.aborted) throw new RetouchError("cancelled", "Cancelled.");
        return this.o.engine.request<{ state?: unknown; message?: unknown; changes?: unknown } | null>(
          "skinMask", { source, cacheDir: dir, size: [width, height] }, { priority: "now", dropOnly: true, signal },
        );
      });
      const reply = await Promise.race([asked, dropped]);
      if (stale()) return { photoId, state: "stale" };
      if (reply?.state === "none") {
        return { photoId, state: "none", message: typeof reply.message === "string" ? reply.message : SKIN_WORDS.noFace };
      }
      if (reply?.state !== "ready" || !this.whole(reply.changes, width, height)) return failed("the engine's reply was", reply);
      return { photoId, state: "ready", width, height };
    } catch (error) {
      return stale() ? { photoId, state: "stale" } : failed(error);
    }
  }

  /** The file the engine reads. A .urxm photo's decrypted TIFF is made again first when it is missing or stale. */
  private async source(photo: PhotoRow): Promise<string> {
    return photo.format === "urxm" ? (await openUrxmPhoto(photo, this.o)).path : sourceOf(photo, this.o.cacheDir);
  }

  /** What a photo's maps are made from: when it changes, maps asked for before are for another picture. */
  private madeFrom(photo: PhotoRow): string {
    return `${screenOf(photo)} ${sourceOf(photo, this.o.cacheDir)}`;
  }

  /** Whether the reply lists exactly the two maps, at the screen copy's size. */
  private whole(value: unknown, width: number, height: number): boolean {
    const names = Object.keys(MAPS) as SkinMapName[];
    return Array.isArray(value) && value.length === names.length && names.every((name, i) => {
      const item = value[i] as { name?: unknown; width?: unknown; height?: unknown; channels?: unknown } | null;
      return item?.name === name && item.width === width && item.height === height && item.channels === MAPS[name];
    });
  }

  /** Why a mask was not saved, in plain words. */
  private async reason(error: unknown, target: string): Promise<string> {
    if (error instanceof RetouchError || error instanceof UrxmError) return error.message;
    this.o.log("A mask could not be saved:", error);
    const folder = dirname(target);
    switch (errorCode(error)) {
      // Windows says ENOENT also for a name it can't make a file with (too long, say), in a folder that is there.
      case "ENOENT": case "ENOTDIR": case "ENAMETOOLONG":
        return (await stat(folder).then((it) => it.isDirectory(), () => false)) ? BAD_NAME : folderGone(folder, false).message;
      case "EACCES": case "EPERM": case "EROFS": case "EBUSY": case "EISDIR":
        return `Ultimate Retoucher can’t write “${basename(target)}” in the folder “${basename(folder) || folder}”. Choose another name or folder.`;
      default:
        return GENERIC;
    }
  }

  /** Removes a part file; a virus scanner may hold it for a moment, so a failure is tried once more after a short wait. */
  private async discard(part: string): Promise<void> {
    try {
      await this.o.remove(part);
    } catch {
      await new Promise<void>((done) => setTimeout(done, this.o.retryWaitMs));
      try {
        await this.o.remove(part);
      } catch (error) {
        this.o.log("Could not delete a part file:", error);
      }
    }
  }
}
