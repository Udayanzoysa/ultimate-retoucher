import type { BatchSummary } from "./batch-api.ts";

export const fastestPollMs = 2_000;
export const slowestPollMs = 10_000;

export function sameCounts(first: BatchSummary, second: BatchSummary): boolean {
  return Object.entries(second.counts).every(([status, count]) => first.counts[status as keyof typeof first.counts] === count);
}

/** How long to wait before the next summary: 2 s while the counts change, slowing to 10 s while they do not, 0 to stop. */
export function nextPollMs(previous: BatchSummary | null, current: BatchSummary, lastMs: number, uploading = false): number {
  const { queued, processing } = current.counts;
  if (!queued && !processing && !uploading) return 0;
  if (!previous || !lastMs || !sameCounts(previous, current)) return fastestPollMs;
  return Math.min(slowestPollMs, lastMs * 1.5);
}

/**
 * Whether the first page of a batch's photos shows older counts than the summary and should be read again. `readAt`:
 * the counts when it was read; `asked`: the last read asked for this way, so one that fails is not repeated.
 */
export function firstPageIsOld({ page, busy, readAt, counts, asked, filter }: {
  page: number; busy: boolean; readAt: string | undefined; counts: string; asked: string; filter: string;
}): boolean {
  return page === 1 && !busy && readAt !== undefined && readAt !== counts && asked !== `${filter}:${counts}`;
}
