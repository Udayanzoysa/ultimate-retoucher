import { guarded, type KeyStore } from "../key-store.ts";
import type { BatchSummary } from "./batch-api.ts";
import { newWork, type BatchWork } from "./batch-run.ts";
import { fileKey } from "./file-check.ts";

/** Files can’t outlive the tab, so each batch’s wait here, from its start to its page and from one visit to the next. */
const works = new Map<string, BatchWork<File>>();

export function handOver(batchId: string, files: Iterable<File>): BatchWork<File> {
  const work = works.get(batchId) ?? newWork<File>([]);
  const added = new Set<string>();
  for (const file of files) {
    work.files.add(file);
    added.add(fileKey(file));
  }
  // A refused photo that is picked again is asked for again.
  for (const [imageId, { file }] of work.refused) if (added.has(fileKey(file))) work.refused.delete(imageId);
  works.set(batchId, work);
  return work;
}

export function workOf(batchId: string): BatchWork<File> | undefined {
  return works.get(batchId);
}

export function dropWork(batchId: string): void {
  works.delete(batchId);
}

export const batchStorage = guarded(() => window.localStorage);

const entryName = (batchId: string) => `studio-batch-chosen:${batchId}`;

/** How many photos were chosen for a batch while some of them may not be in it; 0 when none are missing. */
export function chosenCount(storage: KeyStore, batchId: string): number {
  return Number(storage.getItem(entryName(batchId))) || 0;
}

export function rememberChosen(storage: KeyStore, batchId: string, count: number): void {
  storage.setItem(entryName(batchId), String(Math.max(count, chosenCount(storage, batchId))));
}

export function forgetChosen(storage: KeyStore, batchId: string): void {
  storage.removeItem(entryName(batchId));
}

/**
 * Forgets the count of a batch that is finished: nothing runs, and it holds as many photos as were chosen. So it is
 * also forgotten when the tab was closed before it could be. Files still waiting in this tab keep it.
 */
export function forgetFinished(storage: KeyStore, batchId: string, { counts }: Pick<BatchSummary, "counts">): void {
  if (workOf(batchId) || counts.queued || counts.processing || !counts.total) return;
  if (counts.total >= chosenCount(storage, batchId)) forgetChosen(storage, batchId);
}

/** Gives a batch its files. The files come first: they matter more than the count. */
export function startWork(storage: KeyStore, batchId: string, files: File[]): BatchWork<File> {
  const work = handOver(batchId, files);
  rememberChosen(storage, batchId, files.length);
  return work;
}

/** What is still to do for a batch; a cancelled one takes no more photos, so its files are let go. */
export function workFor(storage: KeyStore, batchId: string, cancelled: boolean): BatchWork<File> | undefined {
  if (cancelled) {
    dropWork(batchId);
    forgetChosen(storage, batchId);
  }
  return workOf(batchId);
}

/**
 * After a run, with how many photos the batch holds. Once nothing more can come, the chosen count is forgotten, so a
 * reload asks for no file; refused photos stay listed in this tab. Identical pictures are one photo of the batch.
 * While chosen photos were neither picked in this tab nor are in the batch, the count stays, so the page asks for them.
 */
export function closeWork(storage: KeyStore, batchId: string, total: number): void {
  const work = workOf(batchId);
  if (!work || work.files.size || work.uploaded.size) return;
  const files = new Map([...work.taken].map(([file, jobId]) => [jobId, file]));
  const copies = work.taken.size - files.size;
  // `total` may be a little old; what this tab added is in the batch in any case.
  const known = Math.max(total, files.size) + work.refused.size;
  if (known + copies < chosenCount(storage, batchId)) return;
  forgetChosen(storage, batchId);
  if (!work.refused.size) dropWork(batchId);
}
