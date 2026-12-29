import { dayLabel } from "../../../components/dates.ts";
import { photosWords, simulatedBilling } from "../selection/selection-words.ts";
import type { BatchCounts, BatchSummary } from "./batch-api.ts";

const numbers = new Intl.NumberFormat("en-LK");
const tenths = new Intl.NumberFormat("en-LK", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const missingPhotos = "Some of the chosen photos are not in this batch. If another tab is still uploading them, leave it open. If not, pick the same files again to add the rest: photos already in the batch are not added twice.";
export const emptyBatch = "This batch has no photos yet. Pick the photos to add.";
export const limitedUploads = "The server is taking uploads more slowly right now. They continue by themselves.";
export const someStartedAgain = "Some photos were started again. Check the list, then press Retry failed for the rest.";

export const heldForCheck = "These photos can’t be started again yet: their credits need a check by our team.";

export function countWords(count: number): string {
  return numbers.format(count);
}

export function retryProgressLine(started: number, total: number): string {
  return `Starting again: ${countWords(started)} of ${photosWords(total)}`;
}

/** Why a retry stopped early, after how many photos it had started. */
export function retryStoppedLine(started: number, why: string): string {
  return started ? `${photosWords(started)} ${started === 1 ? "was" : "were"} started again. ${why}` : why;
}

function sizeWords(bytes: number): string {
  const megabytes = bytes / 1024 ** 2;
  return megabytes >= 1024 ? `${tenths.format(megabytes / 1024)} GB` : `${tenths.format(Math.max(megabytes, 0.1))} MB`;
}

export function pickedLine(count: number, bytes: number): string {
  return `${photosWords(count)} · ${sizeWords(bytes)}`;
}

export function defaultBatchName(now: Date): string {
  return `Batch ${dayLabel(now.toISOString())}`;
}

export function creditsWords({ credits, billingSimulated }: Pick<BatchSummary, "credits" | "billingSimulated">): string {
  const parts = [`${numbers.format(credits.held)} held`, `${numbers.format(credits.charged)} charged`, `${numbers.format(credits.released)} returned`];
  return [...parts, ...(billingSimulated ? [simulatedBilling] : [])].join(" · ");
}

/** `total`: photos in the batch. `here`: photos uploaded from this tab, those not in the batch yet included. `of`: all of them. */
export function uploadedCount({ total, here, of }: { total: number; here: number; of: number }): number {
  return Math.min(of, Math.max(total, here));
}

export function batchProgress(counts: BatchCounts, chosen: number): { ended: number; of: number } {
  return { ended: counts.completed + counts.failed + counts.cancelled + counts.needs_review, of: Math.max(chosen, counts.total) };
}

export function isWorking({ counts }: Pick<BatchSummary, "counts">): boolean {
  return counts.queued + counts.processing > 0;
}

/** `waiting`: some chosen photos still have to be uploaded or added. */
export function batchState(batch: Pick<BatchSummary, "counts" | "paused" | "cancelled">, uploading: boolean, waiting = false): string {
  if (batch.cancelled) return isWorking(batch) ? "Cancelled. Photos already started still finish." : "Cancelled";
  if (!isWorking(batch) && !uploading) {
    if (!batch.counts.total) return "No photos yet";
    return waiting ? "Some photos are not in the batch yet" : "Finished";
  }
  if (!batch.paused) return "In progress";
  const paused = "Paused. Photos already started still finish.";
  return uploading ? `${paused} This page keeps uploading; uploaded photos wait until you resume.` : paused;
}

/** Why “Retry failed” has to wait, or null: its price is for the failed photos, and more may fail while photos run. */
export function retryBlocked(batch: Pick<BatchSummary, "counts">): string | null {
  return isWorking(batch) ? "You can retry the failed photos when the others are done." : null;
}

const countNames: [keyof BatchCounts, string][] = [
  ["queued", "queued"], ["processing", "processing"], ["completed", "finished"], ["failed", "failed"],
  ["needs_review", "need review"], ["cancelled", "cancelled"],
];

export function countsLine(counts: BatchCounts): string {
  return [photosWords(counts.total), ...countNames.flatMap(([key, name]) => counts[key] ? [`${numbers.format(counts[key])} ${name}`] : [])].join(" · ");
}

export function retryableFailed({ counts, cancelled }: Pick<BatchSummary, "counts" | "cancelled">): number {
  return cancelled ? 0 : counts.failed;
}
