import { EXPORT_PAGE, type ExportsView, type ExportStatus, type QueueItem } from "../shared/contract.ts";
import { PREMIUM_TEMPLATE_PREFIX } from "./premium-preview.ts";
import type { Exporter } from "./exporter.ts";
import type { ExportKind, ExportRow, Library } from "./library.ts";

/** What the window shows of the export queue. It never gets every row of a large batch, only counts and pages. */

/** Template names by template id, for the batches' names. */
export type TemplateNames = ReadonlyMap<string, string>;

const batchName = (kind: ExportKind, templateId: string | null, names: TemplateNames): string =>
  kind === "save-back" ? "Save back to Lightroom" : templateId?.startsWith(PREMIUM_TEMPLATE_PREFIX) ? "Premium preview" : (templateId !== null && names.get(templateId)) || "Export";

const queueItem = (row: ExportRow, photoName: string, names: TemplateNames): QueueItem => ({
  id: row.id, place: row.place, batchId: row.batchId, batchName: batchName(row.kind, row.templateId, names), photoId: row.photoId, photoName,
  kind: row.kind, status: row.status, message: row.message, targetPath: row.targetPath,
});

/** Looks each photo's name up once. */
function namesOf(library: Library): (photoId: string) => string {
  const known = new Map<string, string>();
  return (photoId) => {
    const name = known.get(photoId) ?? library.photo(photoId)?.name ?? "";
    known.set(photoId, name);
    return name;
  };
}

/** The exports part of the state: the session's batches with exact counts, its newest rows and its last changes, and what is left in the app. */
export function exportState(
  library: Library, queue: Pick<Exporter, "paused" | "workers" | "changes" | "accountId">, sessionId: string | null, names: TemplateNames,
): ExportsView {
  const { paused, workers, accountId, changes: { from, upTo, ids } } = queue;
  const left = library.unfinishedCount();
  const cloud = accountId === null ? null : library.cloudLeft(accountId);
  const leftEngines = library.unfinishedEngines().filter((id) => id === "local" || (cloud !== null && cloud.unfinished > 0));
  const toCloud = { photos: cloud?.toSend ?? 0, credits: cloud?.credits ?? 0 };
  if (sessionId === null) return { batches: [], paused, workers, left, leftEngines, toCloud, recent: [], changes: { from, upTo, rows: [] } };
  const photoName = namesOf(library);
  const items = (rows: ExportRow[]) => rows.map((row) => queueItem(row, photoName(row.photoId), names));
  return {
    batches: library.batchCounts(sessionId).map(({ batchId, createdAt, engine, counts, total, kind, templateId, hasFile }) => ({
      batchId, name: batchName(kind, templateId, names), createdAt, engine, counts, total, canOpenFolder: hasFile,
    })),
    paused,
    workers,
    left,
    leftEngines,
    toCloud,
    recent: items(library.exports(sessionId, EXPORT_PAGE)),
    changes: { from, upTo, rows: items(library.exportsOf(sessionId, ids)) },
  };
}

/** One page of a batch's rows, in the order they were queued. */
export function rowsPage(library: Library, names: TemplateNames, batchId: string, offset: number, status?: ExportStatus): QueueItem[] {
  const photoName = namesOf(library);
  return library.exportsPage(batchId, offset, EXPORT_PAGE, status).map((row) => queueItem(row, photoName(row.photoId), names));
}
