import { rm } from "node:fs/promises";
import { join } from "node:path";
import { idArg } from "./ipc-args.ts";
import type { Library } from "./library.ts";
import { WORKING_COPY } from "./sources.ts";
import { dropOpened } from "./urxm-open.ts";

/** The library setting that lists the RAW and .urxm photos whose working copies are kept, newest first. */
const RECENT = "rawRecent";

export type RawCopiesOptions = {
  library: Library;
  cacheDir: string;
  keep?: number;
  /** The photo open in the tools: its copy is never deleted, even when it falls off the end of the list. */
  pinned?: () => string | null;
  log?: (...args: unknown[]) => void;
};

/**
 * Keeps the working copies of the most recently used RAW and .urxm photos, in one list. A RAW's copy that is deleted is
 * developed again, with the photo's saved recipe, when the photo is opened; only `developed.tif` is deleted, never the RAW
 * or its record. A .urxm's decrypted TIFF goes with its record, and is decrypted again when the photo is next used.
 */
export class RawCopies {
  private readonly o: Required<RawCopiesOptions>;
  /** The photos whose .urxm export is running, with how many exports hold each. */
  private readonly pins = new Map<string, number>();
  /** Pinned photos that fell off the list: their copies go with the next `remember` once nothing pins them. */
  private readonly held = new Set<string>();
  /** One `remember` or `forget` at a time, so two never read the same list. */
  private chain: Promise<void> = Promise.resolve();

  constructor(options: RawCopiesOptions) {
    this.o = { keep: 20, pinned: () => null, log: (...args) => console.error(...args), ...options };
  }

  /** The ids of the photos whose working copies are kept: listed, and still in the library. Throws when the library cannot be read. */
  kept(): ReadonlySet<string> {
    return new Set(this.recent().filter((id) => this.o.library.photo(id) !== null));
  }

  /** Takes photos removed from the library off the list. Their files are not touched. */
  async forget(photoIds: readonly string[]): Promise<void> {
    const gone = new Set(photoIds);
    const next = this.chain.then(() => {
      for (const id of gone) this.held.delete(id);
      this.o.library.setSetting(RECENT, JSON.stringify(this.recent().filter((id) => !gone.has(id))));
    });
    this.chain = next.catch(() => undefined);
    await next;
  }

  /** The saved list, newest first; empty when it is broken. */
  private recent(): string[] {
    const saved = this.o.library.setting(RECENT) ?? "[]";
    try {
      const parsed: unknown = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }

  /** Keeps the photo's copy, whatever the limit says, until the function it returns is called. */
  pin(photoId: string): () => void {
    this.pins.set(photoId, (this.pins.get(photoId) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = this.pins.get(photoId)! - 1;
      if (left > 0) this.pins.set(photoId, left);
      else this.pins.delete(photoId);
    };
  }

  /** Puts the photo first; deletes the working copies of the photos that fell off the end, but the pinned ones'. */
  async remember(photoId: string): Promise<void> {
    const next = this.chain.then(() => this.run(photoId));
    this.chain = next.catch(() => undefined);
    await next;
  }

  private async run(photoId: string): Promise<void> {
    let recent: string[] = [];
    try {
      recent = this.recent();
    } catch { /* not readable: start again */ }
    const order = [...new Set([photoId, ...recent])];
    const kept = order.slice(0, Math.max(1, this.o.keep));
    const dropped = [...new Set([...order.slice(kept.length), ...this.held])].filter((id) => !kept.includes(id));
    this.held.clear();
    try {
      this.o.library.setSetting(RECENT, JSON.stringify(kept));
    } catch (error) {
      this.o.log("The recent photos could not be saved:", error);
    }
    const pinned = this.o.pinned();
    for (const id of dropped) {
      if (this.pins.has(id)) {
        this.held.add(id);
        continue;
      }
      if (id === pinned) continue;
      try {
        idArg(id); // the list is read from a setting: only real ids make a path
      } catch {
        continue;
      }
      const folder = join(this.o.cacheDir, id);
      for (const drop of [() => rm(join(folder, WORKING_COPY), { force: true }), () => dropOpened(folder)]) {
        try {
          await drop();
        } catch (error) {
          this.o.log("An old working copy could not be deleted:", error);
        }
      }
    }
  }
}
