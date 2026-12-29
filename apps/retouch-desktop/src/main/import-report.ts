import type { ImportFile, ImportReport } from "../shared/contract.ts";
import type { Refusal } from "./importer.ts";
import type { PhotoRow } from "./library.ts";

/** What the main process remembers of the last import: which photos it added, and what it set aside. */
export type ImportRecord = { sessionId: string | null; photoIds: string[]; already: string[]; refused: Refusal[] };

/**
 * A missing photo that was read once (it has a hash) was added by the import and its file went later: its tile says
 * that it is missing. One without a hash was gone before its first read, so it was never added: it can’t be opened.
 */
function photoFile(photo: PhotoRow): ImportFile {
  const added = photo.status === "ready" || (photo.status === "missing" && photo.sha256 !== null);
  if (added) return { name: photo.name, state: "ready", message: null };
  if (photo.status === "reading") return { name: photo.name, state: "reading", message: null };
  return { name: photo.name, state: "cant-open", message: photo.message };
}

/** The report the window shows: only the record's own photos, as they are now, then the files set aside. */
export function importReport(
  record: ImportRecord,
  photo: (id: string) => PhotoRow | null,
  sessionName: (id: string) => string | null,
): ImportReport {
  const files: ImportFile[] = [];
  for (const id of record.photoIds) {
    const row = photo(id);
    if (row) files.push(photoFile(row));
  }
  for (const name of record.already) files.push({ name, state: "already", message: null });
  for (const refusal of record.refused) files.push({ name: refusal.name, state: "not-supported", message: refusal.message });
  return {
    sessionId: record.sessionId,
    sessionName: record.sessionId === null ? null : sessionName(record.sessionId),
    files,
  };
}
