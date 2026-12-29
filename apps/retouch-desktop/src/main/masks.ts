import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MASK_NAME, parseRetouch } from "../shared/retouch.ts";
import { invalidRequest } from "./ipc-args.ts";
import { decodeGreyPng, encodeGreyPng } from "./png-grey.ts";

/**
 * Portrait Volume mask files: `<photo folder>/retouch/mask-<name>.png`, an 8-bit greyscale PNG at the screen copy's
 * size (255 = the effect is on). The name is the first 16 hex digits of a hash of the size and the bytes, so the
 * same mask is one file and the settings can name it. The engine reads the same path at export.
 */

const FILE = /^mask-([0-9a-f]{16})\.png$/;
const folderOf = (photoDir: string) => join(photoDir, "retouch");
const fileOf = (photoDir: string, name: string) => join(folderOf(photoDir), `mask-${name}.png`);

export function maskName(width: number, height: number, data: Uint8Array): string {
  return createHash("sha256").update(`${width}x${height}\n`).update(data).digest("hex").slice(0, 16);
}

/** Writes the mask (through a part file and a rename) unless that file is already there. Returns its name. */
export async function writeMask(photoDir: string, width: number, height: number, data: Uint8Array): Promise<string> {
  const name = maskName(width, height, data);
  const target = fileOf(photoDir, name);
  await mkdir(folderOf(photoDir), { recursive: true });
  try {
    if ((await stat(target)).isFile()) return name;
  } catch {
    // not there yet
  }
  const part = `${target}.${randomUUID()}.part`;
  try {
    await writeFile(part, encodeGreyPng(width, height, data));
    await rename(part, target);
  } catch (error) {
    await rm(part, { force: true }).catch(() => undefined);
    throw error;
  }
  return name;
}

export async function readMask(photoDir: string, name: string): Promise<{ width: number; height: number; data: Uint8Array }> {
  if (!MASK_NAME.test(name)) throw invalidRequest();
  return decodeGreyPng(await readFile(fileOf(photoDir, name)));
}

/** Deletes the photo's mask files whose names are not in `keep`. Returns how many it deleted. */
export async function pruneMasks(photoDir: string, keep: ReadonlySet<string>): Promise<number> {
  let names: string[];
  try {
    names = await readdir(folderOf(photoDir));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  let count = 0;
  for (const file of names) {
    const match = FILE.exec(file);
    if (!match || keep.has(match[1]!)) continue;
    await rm(join(folderOf(photoDir), file), { force: true });
    count += 1;
  }
  return count;
}

/**
 * The `saveMask` handler without Electron: the mask must be the size of the photo's screen copy. A mask that is 255
 * everywhere is no mask: nothing is written and the answer is null. Otherwise the answer is the file's name.
 */
export async function saveMaskFor(
  photoDir: string,
  expected: { width: number; height: number },
  mask: { width: number; height: number; data: ArrayBuffer },
): Promise<string | null> {
  if (mask.width !== expected.width || mask.height !== expected.height || mask.data.byteLength !== mask.width * mask.height) {
    throw invalidRequest();
  }
  const data = new Uint8Array(mask.data);
  if (data.every((v) => v === 255)) return null;
  return writeMask(photoDir, mask.width, mask.height, data);
}

/** The settings of one stored copy, or null when a newer app wrote them (`v` above 2) or they do not parse. */
function readForKeep(stored: unknown) {
  const v = typeof stored === "object" && stored !== null ? (stored as { v?: unknown }).v : undefined;
  if (typeof v === "number" && v > 2) return null;
  try {
    return parseRetouch(stored);
  } catch {
    return null;
  }
}

/** What the clean-up needs to know about the library. */
export type MaskSource = {
  /** The photo's settings (`settings.retouch` inside), or null when no photo has this id. */
  photoSettings(photoId: string): { retouch?: unknown } | null;
  /** The retouch settings of every export row of the photo, queued or done. */
  exportRetouch(photoId: string): unknown[];
};

/**
 * At app start: in every photo folder with a `retouch` folder, keeps the masks the photo's settings and its export
 * rows name, and deletes the others. A folder with no photo is left alone, and so is a photo whose settings (or a
 * row's) come from a newer version or do not parse, whose masks this version cannot tell. Errors are told to `log`, never thrown.
 * Returns how many files it deleted.
 */
export async function pruneAllMasks(
  cacheDir: string,
  source: MaskSource,
  log: (...args: unknown[]) => void = () => undefined,
): Promise<number> {
  let total = 0;
  try {
    for (const entry of await readdir(cacheDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      try {
        const photo = source.photoSettings(entry.name);
        if (!photo) continue;
        const sets = [photo.retouch, ...source.exportRetouch(entry.name)].filter((r) => r != null).map(readForKeep);
        if (sets.some((s) => s === null)) continue; // newer or unreadable: the masks it names cannot be told
        const keep = new Set<string>();
        for (const settings of sets) if (settings!.volume.mask !== null) keep.add(settings!.volume.mask);
        total += await pruneMasks(join(cacheDir, entry.name), keep);
      } catch (error) {
        log("Old mask files could not be cleaned up for a photo:", error);
      }
    }
  } catch (error) {
    log("Old mask files could not be cleaned up:", error);
  }
  return total;
}
