import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream, existsSync, statSync } from "node:fs";
import { copyFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { isRaw } from "../shared/file-types.ts";
import { anyOn, readRetouch, TOOL_ORDER } from "../shared/retouch.ts";
import { classify } from "./importer.ts";
import type { Importer } from "./importer.ts";
import type { Library, PhotoRow } from "./library.ts";
import { URXM_EXTENSION } from "./urxm.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TOOLS_OFF = "Lightroom sent a changed copy of this photo. Retouch tools were switched off so the retouching isn’t applied twice.";

/** The photo files in the launch arguments. `argv[0]` is dropped, and `argv[1]` too when the app is not packaged. */
export function filesFromArgv(argv: string[], cwd: string, packaged: boolean): string[] {
  const files: string[] = [];
  for (const arg of argv.slice(packaged ? 1 : 2)) {
    if (arg.startsWith("-")) continue;
    const path = resolve(cwd, arg);
    if (classify(path) !== "photo") continue;
    try {
      if (statSync(path).isFile()) files.push(path);
    } catch {
      // Not there: not a photo we can open.
    }
  }
  return files;
}

/** Whether a file opens in a normal session: a RAW or a .urxm, which Lightroom's *Edit in* never sends. */
const opensHere = (path: string) => isRaw(path) || path.toLowerCase().endsWith(URXM_EXTENSION);

/** RAW and .urxm files apart from the rest, order kept. They open in a normal session; only the rest is for Lightroom's round trip. */
export function splitArrivals(paths: string[]): { lightroom: string[]; session: string[] } {
  return { lightroom: paths.filter((path) => !opensHere(path)), session: paths.filter(opensHere) };
}

/**
 * Hands arrivals on: RAW and .urxm files to `openInSession`, the rest to `toLightroom`. An opener that throws is logged
 * and never stops the other files, and nothing here throws, so the caller (also at startup) is never stopped.
 */
export function deliverArrivals(
  paths: string[],
  to: { openInSession: (files: string[]) => void; toLightroom: (files: string[]) => Promise<unknown> },
  report: (what: string, error: unknown) => void,
): void {
  const parts = splitArrivals(paths);
  if (parts.session.length > 0) {
    try {
      to.openInSession(parts.session);
    } catch (error) {
      report("RAW or .urxm files could not be opened:", error);
    }
  }
  if (parts.lightroom.length > 0) {
    try {
      to.toLightroom(parts.lightroom).catch((error: unknown) => report("Files from Lightroom could not be opened:", error));
    } catch (error) {
      report("Files from Lightroom could not be opened:", error);
    }
  }
}

/** "Lightroom 17 Dec 2026", from the local date. */
export function lightroomSessionName(date: Date): string {
  return `Lightroom ${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** What Lightroom's *Edit in* sends us: each file gets a byte snapshot, and only the snapshot is ever read by the engine. */
export class Lightroom {
  private readonly library: Library;
  private readonly importer: Pick<Importer, "ingestPhoto">;
  private readonly userData: string;
  private readonly onOpen: (sessionId: string, photoId: string) => void;
  private readonly now: () => Date;
  private readonly log: (message: string) => void;
  private readonly notify: (title: string, lines: string[]) => void;
  private queue: Promise<void> = Promise.resolve();

  constructor(o: {
    library: Library;
    importer: Pick<Importer, "ingestPhoto">;
    userData: string;
    onOpen: (sessionId: string, photoId: string) => void;
    now?: () => Date;
    log?: (message: string) => void;
    /** Shows a notice in the window. */
    notify?: (title: string, lines: string[]) => void;
  }) {
    this.library = o.library;
    this.importer = o.importer;
    this.userData = o.userData;
    this.onOpen = o.onOpen;
    this.now = o.now ?? (() => new Date());
    this.log = o.log ?? ((message) => console.warn(message));
    this.notify = o.notify ?? (() => undefined);
  }

  /** Takes the arrivals one at a time, in order. Resolves when this call's paths are done. */
  arrive(paths: string[]): Promise<void> {
    const run = this.queue.then(() => this.process(paths));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async process(paths: string[]): Promise<void> {
    let last: { sessionId: string; photoId: string } | null = null;
    for (const path of paths) {
      try {
        const opened = await this.one(path);
        if (opened) last = opened;
      } catch (error) {
        this.log(`Lightroom file skipped: ${path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (last) this.onOpen(last.sessionId, last.photoId);
  }

  private async one(path: string): Promise<{ sessionId: string; photoId: string } | null> {
    if (!(await stat(path).then((s) => s.isFile(), () => false))) {
      this.log(`Lightroom file is gone: ${path}`);
      return null;
    }
    const known = this.library.photosAtPath(path).find((p) => p.snapshotPath !== null);
    if (known) {
      const sha = await sha256Of(path);
      if (sha === known.savedBackSha256 || sha === known.sha256) return { sessionId: known.sessionId, photoId: known.id };
      await this.replaceSnapshot(known, path);
      this.toolsOffAfterSaveBack(known);
      await this.importer.ingestPhoto(known.id);
      return { sessionId: known.sessionId, photoId: known.id };
    }
    // Copy first, into a folder of its own, so no row exists without a snapshot.
    const incoming = join(this.userData, "snapshots", `.incoming-${randomUUID()}`);
    const incomingFile = join(incoming, basename(path));
    try {
      await mkdir(incoming, { recursive: true });
      await this.copyOver(path, incomingFile);
    } catch (error) {
      await rm(incoming, { recursive: true, force: true });
      throw error;
    }
    let photo: PhotoRow;
    try {
      photo = this.library.addPhoto(this.todaySession(), path, basename(path));
    } catch (error) {
      await rm(incoming, { recursive: true, force: true });
      throw error;
    }
    const folder = join(this.userData, "snapshots", photo.id);
    const snapshot = join(folder, basename(path));
    try {
      await rm(folder, { recursive: true, force: true });
      await rename(incoming, folder);
    } catch (error) {
      await rm(incoming, { recursive: true, force: true });
      this.log(`Lightroom snapshot could not be placed for ${path}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
    this.library.updatePhoto(photo.id, { snapshotPath: snapshot });
    await this.importer.ingestPhoto(photo.id);
    return { sessionId: photo.sessionId, photoId: photo.id };
  }

  /**
   * A new snapshot of a photo whose last Save back had a tool on is Lightroom's edit of that Save back: it already
   * holds the retouching. The photo's tools are switched off (no Undo step, every other setting kept), with a notice.
   */
  private toolsOffAfterSaveBack(photo: PhotoRow): void {
    const last = this.library.lastSaveBack(photo.id);
    if (!last?.retouch || !anyOn(last.retouch)) return;
    const { settings, newer } = readRetouch(this.library.photo(photo.id)?.settings.retouch);
    if (newer || !anyOn(settings)) return;
    const off = structuredClone(settings);
    for (const tool of TOOL_ORDER) off[tool].on = false;
    this.library.setRetouch(photo.id, off);
    this.notify(photo.name, [TOOLS_OFF]);
  }

  private todaySession(): string {
    const name = lightroomSessionName(this.now());
    const found = this.library.sessions().find((s) => s.kind === "lightroom" && s.name === name);
    return (found ?? this.library.addSession(name, "lightroom")).id;
  }

  private snapshotPath(photoId: string, path: string): string {
    return join(this.userData, "snapshots", photoId, basename(path));
  }

  private async replaceSnapshot(photo: PhotoRow, path: string): Promise<void> {
    const snapshot = photo.snapshotPath ?? this.snapshotPath(photo.id, path);
    await mkdir(dirname(snapshot), { recursive: true });
    await this.copyOver(path, snapshot);
    if (photo.snapshotPath !== snapshot) this.library.updatePhoto(photo.id, { snapshotPath: snapshot });
  }

  /** Copies to a temp file next to the snapshot, then renames it over the snapshot (our own file). */
  private async copyOver(path: string, snapshot: string): Promise<void> {
    const temp = `${snapshot}.${randomUUID()}.part`;
    try {
      await copyFile(path, temp, constants.COPYFILE_EXCL);
      await rename(temp, snapshot);
    } catch (error) {
      if (existsSync(temp)) await rm(temp, { force: true });
      throw error;
    }
  }
}
