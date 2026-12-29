import { existsSync } from "node:fs";
import { join } from "node:path";
import { rawOf, type PhotoRow } from "./library.ts";
import { OPENED } from "./urxm-open.ts";

/** A RAW photo's developed 16-bit working copy, in its cache folder. */
export const WORKING_COPY = "developed.tif";

/**
 * Whether the engine's record of a working copy (`developed.json`) is of a TIFF with this length and modified time, made for
 * `recipeKey`. All uncompressed copies of one photo have the same length, so the record names the time too: nanoseconds as
 * text, too large for a number. A record of an older build has none and is judged without it. `time` null: not asked.
 */
export function recordFits(record: unknown, recipeKey: string | null, size: bigint, time: bigint | null): boolean {
  if (typeof record !== "object" || record === null) return false;
  const { recipeKey: key, bytes, mtime } = record as { recipeKey?: unknown; bytes?: unknown; mtime?: unknown };
  return key === recipeKey && bytes === Number(size) && (mtime === undefined || (typeof mtime === "string" && (time === null || mtime === time.toString())));
}

/**
 * The file the engine reads for a photo: the working copy for a RAW, the decrypted TIFF for a .urxm (which may not be
 * there yet: `openUrxmPhoto` makes it), else Lightroom's snapshot or the original.
 */
export function sourceOf(photo: Pick<PhotoRow, "id" | "format" | "snapshotPath" | "path">, cacheDir: string): string {
  if (photo.format === "raw") return join(cacheDir, photo.id, WORKING_COPY);
  if (photo.format === "urxm") return join(cacheDir, photo.id, OPENED);
  return photo.snapshotPath ?? photo.path;
}

/** A RAW photo whose picture is not the developed one yet: provisional or developing. */
export function awaitingDevelopment(photo: Pick<PhotoRow, "format" | "settings">): boolean {
  const raw = rawOf(photo);
  return raw !== null && (raw.state === "provisional" || raw.state === "developing");
}

/** What the open photo's pictures were made from; a change means they are for another picture. */
export function screenOf(photo: Pick<PhotoRow, "status" | "sha256" | "message" | "format" | "settings">): string {
  const raw = rawOf(photo);
  return `${photo.status} ${photo.sha256 ?? ""} ${photo.message ?? ""} ${raw?.recipeKey ?? ""} ${raw?.state ?? ""}`;
}

/** The `?v=` of a media URL: the source's SHA-256, and for a RAW its recipe key or state, so a development changes it. */
export function mediaVersion(photo: Pick<PhotoRow, "sha256" | "format" | "settings">): string {
  const sha = (photo.sha256 ?? "").slice(0, 8);
  const raw = rawOf(photo);
  if (!raw) return sha;
  return `${sha}-${raw.recipeKey !== null && !awaitingDevelopment(photo) ? raw.recipeKey.slice(0, 8) : raw.state}`;
}

/**
 * Whether the photo's picture files can be served: always for other formats; for a RAW, only once the engine has written
 * `screen.jpg` and `thumb.jpg` (a RAW with no embedded preview has none until it is developed).
 */
export function hasPicture(photo: Pick<PhotoRow, "id" | "format">, cacheDir: string, exists: (path: string) => boolean = existsSync): boolean {
  if (photo.format !== "raw") return true;
  return exists(join(cacheDir, photo.id, "screen.jpg")) && exists(join(cacheDir, photo.id, "thumb.jpg"));
}
