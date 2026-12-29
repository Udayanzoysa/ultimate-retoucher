import { ApiError } from "@founders/api-client";
import { startProblem } from "../selection/selection-words.ts";
import type { BatchSummary } from "./batch-api.ts";
import { retryableFailed, retryBlocked, retryStoppedLine } from "./batch-words.ts";

export const mostRetryCalls = 40;

/**
 * How a confirmed retry ended. `refused`: the server said why it stopped (`why` also says how many photos were
 * started). `lost`: a call got no answer, so what it did is not known. `held`: nothing was started and nothing is left
 * to try, yet photos are still failed: the server leaves out those whose credits support must check.
 */
export type RetryEnd =
  | { end: "done"; batch: BatchSummary }
  | { end: "held"; batch: BatchSummary }
  | { end: "refused"; batch: BatchSummary; code: string; why: string }
  | { end: "lost"; batch: BatchSummary };

/**
 * One confirmed retry: the same call again while the server has failed photos left to try and each call starts some.
 * `read` gets the batch as it is now; when that fails too, the last answer stands. A first call that fails is thrown.
 */
export async function runRetry({ call, read, onStep }: {
  call: () => Promise<BatchSummary>;
  read: () => Promise<BatchSummary>;
  /** After an answer that is followed by another call. */
  onStep: (batch: BatchSummary, started: number) => Promise<void>;
}): Promise<RetryEnd> {
  let last: BatchSummary | null = null;
  let started = 0;
  const now = (fallback: BatchSummary) => read().catch(() => fallback);
  const refused = async (fallback: BatchSummary, { code, message }: { code: string; message: string }): Promise<RetryEnd> =>
    ({ end: "refused", batch: await now(fallback), code, why: retryStoppedLine(started, message) });
  for (let calls = 1; ; calls++) {
    let batch: BatchSummary;
    try {
      batch = await call();
    } catch (error) {
      if (!last) throw error;
      // A 4xx is an answer: this call made no job. 408 is a time-out, so it may have.
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) return refused(last, error);
      return { end: "lost", batch: await now(last) };
    }
    const step = batch.retry;
    started += step?.started ?? 0;
    if (step?.refusal) return refused(batch, step.refusal);
    if (step && !started && step.left <= 0 && batch.counts.failed > 0) return { end: "held", batch };
    if (!step || step.left <= 0 || step.started <= 0) return { end: "done", batch };
    if (calls === mostRetryCalls) return { end: "done", batch: await now(batch) };
    last = batch;
    await onStep(batch, started);
  }
}

/**
 * What to do when “Retry failed” was not started. `again`: more photos failed since the price was shown, so the page
 * asks for a new price and shows it with the server’s message; nothing starts without a new press.
 */
export function retryAnswer(error: unknown): { again: string } | { problem: string; close: boolean } {
  if (error instanceof ApiError && error.code === "quote_changed") return { again: error.message };
  const { text, close } = startProblem(error);
  return { problem: text, close };
}

/** A new price for the photos that are failed now; null when nothing can be retried any more. */
export async function priceRetry<Q>(read: () => Promise<BatchSummary>, price: (batch: BatchSummary) => Promise<Q>): Promise<Q | null> {
  const batch = await read();
  return retryableFailed(batch) && !retryBlocked(batch) ? price(batch) : null;
}
