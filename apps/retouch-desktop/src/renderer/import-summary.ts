import type { ImportFile } from "../shared/contract.ts";

export type ImportCounts = { added: number; reading: number; cantOpen: number; notSupported: number; already: number };

/** What an import came to. `added` is the photos that are in the session, `reading` the part of them still being read. */
export function importCounts(files: ImportFile[]): ImportCounts {
  const counts: ImportCounts = { added: 0, reading: 0, cantOpen: 0, notSupported: 0, already: 0 };
  for (const file of files) {
    if (file.state === "ready" || file.state === "reading") counts.added += 1;
    if (file.state === "reading") counts.reading += 1;
    if (file.state === "cant-open") counts.cantOpen += 1;
    if (file.state === "not-supported") counts.notSupported += 1;
    if (file.state === "already") counts.already += 1;
  }
  return counts;
}

const ORDER: Record<ImportFile["state"], number> = { "cant-open": 0, "not-supported": 0, reading: 1, ready: 1, already: 1 };

/** Problems first, then the rest in import order, so rows do not jump as photos finish reading. */
export function orderedFiles(files: ImportFile[]): ImportFile[] {
  return files.map((file, index) => ({ file, index }))
    .sort((a, b) => ORDER[a.file.state] - ORDER[b.file.state] || a.index - b.index)
    .map(({ file }) => file);
}

/** Shown with "No photos found", when an import read no file at all. */
export const NO_PHOTOS_LINE = "Ultimate Retoucher reads the photos at the top of a folder, not in its subfolders.";

/** "12 files: 10 added · 1 can’t open · 1 not supported". Parts that are zero are left out. */
export function importHeadline(files: ImportFile[]): string {
  if (files.length === 0) return "No photos found";
  const counts = importCounts(files);
  const parts = [
    counts.added > 0 && `${counts.added} added`,
    counts.cantOpen > 0 && `${counts.cantOpen} can’t open`,
    counts.notSupported > 0 && `${counts.notSupported} not supported`,
    counts.already > 0 && `${counts.already} already in this session`,
  ].filter(Boolean);
  return `${files.length} ${files.length === 1 ? "file" : "files"}: ${parts.join(" · ")}`;
}

export type ImportNotice = { headline: string; line: string | null; problems: ImportFile[] };

/**
 * What the banner in a session says about an import into it, or null when there is nothing to report: a file was added
 * and none failed (one still being read has not failed). With failures the headline counts only them.
 */
export function importNotice(files: ImportFile[]): ImportNotice | null {
  const problems = files.filter((file) => file.state === "cant-open" || file.state === "not-supported");
  if (problems.length > 0) return { headline: `${problems.length} ${problems.length === 1 ? "file" : "files"} didn’t import`, line: null, problems };
  if (importCounts(files).added > 0) return null;
  return { headline: importHeadline(files), line: files.length === 0 ? NO_PHOTOS_LINE : null, problems };
}

/** The session button's words: "Open session · 6 photos", or just "Open session" when nothing was added. */
export function openSessionLabel(files: ImportFile[]): string {
  const { added } = importCounts(files);
  return added === 0 ? "Open session" : `Open session · ${added === 1 ? "1 photo" : `${added} photos`}`;
}
