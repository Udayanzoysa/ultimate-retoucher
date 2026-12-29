import { isRawName } from "../camera-raw/raw-file.ts";
import { photosWords } from "../selection/selection-words.ts";

const maxBytes = 64 * 1024 * 1024;
const numbers = new Intl.NumberFormat("en-LK");

export const batchAccept = "image/jpeg,image/png,image/webp,.jpeg,.jpg,.png,.webp";

function problem({ name, size }: { name: string; size: number }): string | null {
  if (isRawName(name)) return "Camera RAW photos are not part of batches yet. Develop them in the Studio first.";
  if (!/\.(?:jpe?g|png|webp)$/i.test(name)) return "Not a JPEG, PNG or WebP photo.";
  if (size === 0) return "This file is empty.";
  return size > maxBytes ? "Larger than 64 MB." : null;
}

/** Which of the picked files can go in a batch (by place in the list), and why the others can’t. */
export function checkFiles(files: { name: string; size: number; type: string }[], limit: number): {
  ok: number[]; refused: { index: number; reason: string }[];
} {
  const ok: number[] = [];
  const refused: { index: number; reason: string }[] = [];
  files.forEach((file, index) => {
    const reason = problem(file) ?? (ok.length >= limit ? `A batch holds up to ${photosWords(limit)}.` : null);
    if (reason) refused.push({ index, reason });
    else ok.push(index);
  });
  return { ok, refused };
}

/**
 * Photos picked on a batch's page: they must fit in the room the batch has left, all of them or none. While photos are
 * `missing`, the pick may hold photos the batch already has (the server takes those as they are and refuses only what
 * is past the limit), so it must only fit in a batch. `add` is by place in the list, `line` says how many go on,
 * `problem` why none does.
 */
export function checkPick(files: Parameters<typeof checkFiles>[0], { limit, total, missing = false }: { limit: number; total: number; missing?: boolean }): {
  add: number[]; refused: { index: number; reason: string }[]; line: string; problem: string;
} {
  const { ok, refused } = checkFiles(files, Infinity);
  const room = missing ? limit : Math.max(0, limit - total);
  if (ok.length > room) {
    const picked = `you picked ${numbers.format(ok.length)}, so nothing was uploaded.`;
    const problem = missing
      ? `A batch holds up to ${photosWords(limit)} and ${picked} Pick ${photosWords(limit)} or fewer.`
      : room
        ? `This batch has room for ${numbers.format(room)} more ${room === 1 ? "photo" : "photos"} and ${picked} Pick ${photosWords(room)} or fewer.`
        : "This batch is full, so nothing was uploaded.";
    return { add: [], refused, line: "", problem };
  }
  const line = ok.length ? `Adding ${photosWords(ok.length)}. Photos already in the batch are not added twice.` : "";
  return { add: ok, refused, line, problem: "" };
}

/**
 * What a batch's page still says about the last pick: “Adding …” while its photos are being added, the refusal while
 * the page still `asking` for photos. The same object when nothing is out of date.
 */
export function pickNotes(
  picked: { line: string; problem: string }, { running, asking }: { running: boolean; asking: boolean },
): { line: string; problem: string } {
  const line = running ? picked.line : "";
  const problem = asking ? picked.problem : "";
  return line === picked.line && problem === picked.problem ? picked : { line, problem };
}

/** The same for a file that is picked again. */
export function fileKey({ name, size, lastModified }: { name: string; size: number; lastModified: number }): string {
  return JSON.stringify([name, size, lastModified]);
}

/** The files picked so far with the newly picked ones; a file picked again is taken once. */
export function joinFiles<T extends { name: string; size: number; lastModified: number }>(known: readonly T[], added: readonly T[]): T[] {
  const files = new Map<string, T>();
  for (const file of [...known, ...added]) {
    const key = fileKey(file);
    if (!files.has(key)) files.set(key, file);
  }
  return [...files.values()];
}
