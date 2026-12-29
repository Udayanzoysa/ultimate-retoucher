import { randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { RetouchError } from "./errors.ts";
import type { PhotoRow } from "./library.ts";
import { decryptFile, readHeader, UrxmError, type UrxmHeader } from "./urxm.ts";

/** A .urxm photo's decrypted TIFF, in its cache folder, and the record of the file it was made from. */
export const OPENED = "opened.tif";
const RECORD = "opened.json";
/** A file `openUrxm` was still writing: one that is found later was left by a crash. */
const PART = /^\.opened\..*\.part$/;
const MISSING = "The original isn’t where it was. Use Find… to show where it is now.";

/** The disk of the photo cache is full, so a .urxm could not be decrypted there. */
export const CACHE_FULL = "The disk that holds Ultimate Retoucher’s cache is full, so this file can’t be opened until some space is free.";

type OpenedRecord = { urxmBytes: number; urxmMtimeMs: number; tifBytes: number };

/** The last call for each folder. Calls for one folder run one after another, so none deletes the file another just made. */
const tails = new Map<string, Promise<void>>();

function inTurn<T>(folder: string, run: () => Promise<T>): Promise<T> {
  const key = resolve(folder);
  const mine = (tails.get(key) ?? Promise.resolve()).then(run);
  const tail = mine.then(() => undefined, () => undefined);
  tails.set(key, tail);
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return mine;
}

/** Runs every deletion, also after one failed, then throws the first error. */
export async function dropEach(deletions: readonly (() => Promise<void>)[]): Promise<void> {
  const errors: unknown[] = [];
  for (const run of deletions) {
    try {
      await run();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) throw errors[0];
}

/** Deletes the part files a crash left in the folder. */
async function dropParts(folder: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  await dropEach(names.filter((name) => PART.test(name)).map((name) => () => rm(join(folder, name), { force: true })));
}

/**
 * Deletes the folder's decrypted TIFF, its record and any part file; one that fails does not stop the others. The photo
 * is decrypted again when it is next used.
 */
export function dropOpened(folder: string): Promise<void> {
  return inTurn(folder, () => dropEach([
    () => rm(join(folder, RECORD), { force: true }),
    () => rm(join(folder, OPENED), { force: true }),
    () => dropParts(folder),
  ]));
}

/**
 * Deletes what a crash left in the photo cache: every part file, and the decrypted TIFF and record of each photo whose id
 * is not in `keep`. A RAW's working copy has other names and is never touched. A folder that fails is logged and skipped.
 */
export async function sweepOpened(
  cacheDir: string,
  keep: ReadonlySet<string>,
  log: (...args: unknown[]) => void = (...args) => console.error(...args),
): Promise<void> {
  let entries: Dirent[];
  try {
    entries = await readdir(cacheDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const folder = join(cacheDir, entry.name);
    try {
      await (keep.has(entry.name) ? inTurn(folder, () => dropParts(folder)) : dropOpened(folder));
    } catch (error) {
      log("A photo’s leftover decrypted files could not be deleted:", error);
    }
  }
}

/** The header when the folder's TIFF is whole and was made from the .urxm file as it is now, else null. */
async function freshHeader(urxmPath: string, folder: string, urxm: { size: number; mtimeMs: number }): Promise<UrxmHeader | null> {
  try {
    const tif = await stat(join(folder, OPENED));
    const record = JSON.parse(await readFile(join(folder, RECORD), "utf8")) as Partial<OpenedRecord> | null;
    if (record?.urxmBytes !== urxm.size || record.urxmMtimeMs !== urxm.mtimeMs || record.tifBytes !== tif.size) return null;
    return (await readHeader(urxmPath)).header;
  } catch {
    return null; // Decrypting again gives the real error, if there is one.
  }
}

/**
 * The .urxm file's TIFF as a file in `folder`, and its header. The TIFF from last time is used again while the .urxm
 * has not changed. A failure leaves no plaintext in the folder; a full disk gives `CACHE_FULL`. Calls for the same
 * folder wait for each other.
 */
export function openUrxm(urxmPath: string, folder: string, key: Buffer | null): Promise<{ path: string; header: UrxmHeader }> {
  return inTurn(folder, () => decryptInto(urxmPath, folder, key));
}

async function decryptInto(urxmPath: string, folder: string, key: Buffer | null): Promise<{ path: string; header: UrxmHeader }> {
  if (!key) throw new UrxmError("no-key");
  const path = join(folder, OPENED);
  const record = join(folder, RECORD);
  const part = join(folder, `.opened.${randomUUID()}.part`);
  const recordPart = join(folder, `.opened.${randomUUID()}.part`);
  try {
    // Read before decrypting: a .urxm that changes meanwhile does not match the record, and is decrypted again next time.
    const urxm = await stat(urxmPath);
    const known = await freshHeader(urxmPath, folder, urxm);
    if (known) return { path, header: known };

    await mkdir(folder, { recursive: true });
    await dropParts(folder);
    await rm(record, { force: true });
    await rm(path, { force: true });
    const header = await decryptFile(urxmPath, part, { key });
    await rename(part, path);
    const made: OpenedRecord = { urxmBytes: urxm.size, urxmMtimeMs: urxm.mtimeMs, tifBytes: (await stat(path)).size };
    await writeFile(recordPart, JSON.stringify(made), { flag: "wx" });
    await rename(recordPart, record);
    return { path, header };
  } catch (error) {
    for (const file of [part, recordPart, record, path]) await rm(file, { force: true }).catch(() => undefined);
    if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw new RetouchError("cache_full", CACHE_FULL);
    throw error;
  }
}

export type UrxmUse = {
  cacheDir: string;
  /** The .urxm key, or null when this build has none. */
  urxmKey: () => Buffer | null;
  /** Notes that the photo's decrypted TIFF is used, so the copy limit counts it (`RawCopies.remember`). */
  onUrxmUsed: (photoId: string) => void | Promise<void>;
};

/**
 * A .urxm photo's TIFF in its cache folder, decrypted when it is missing or stale. The use is noted first, and waited
 * for: a deletion the copy limit had already begun for this photo is then over before the TIFF is looked for.
 */
export async function openUrxmPhoto(photo: Pick<PhotoRow, "id" | "path" | "snapshotPath">, use: UrxmUse): Promise<{ path: string; header: UrxmHeader }> {
  const key = use.urxmKey();
  if (!key) throw new UrxmError("no-key");
  const file = photo.snapshotPath ?? photo.path;
  try {
    await stat(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw code === "ENOENT" || code === "ENOTDIR" ? new RetouchError("missing", MISSING) : error;
  }
  await use.onUrxmUsed(photo.id);
  return openUrxm(file, join(use.cacheDir, photo.id), key);
}
