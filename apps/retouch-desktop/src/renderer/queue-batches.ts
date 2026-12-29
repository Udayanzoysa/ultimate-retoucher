import type { EngineId } from "../shared/catalogue.ts";
import { PROCESSING_NAMES } from "./processing-names.ts";
import type { BatchSummary, ExportsView, QueueItem, QueueStatus } from "../shared/contract.ts";

/** Count words, in the order they are shown. */
const COUNT_WORDS: [QueueStatus, string][] = [
  ["working", "exporting"], ["waiting", "waiting"], ["done", "done"], ["failed", "failed"], ["stopped", "stopped"],
];

export const count = (n: number) => n.toLocaleString("en-US");
const photosOf = (n: number) => `${count(n)} ${n === 1 ? "photo" : "photos"}`;

type Counted = Pick<BatchSummary, "counts">;

/** "3 exporting · 12 done": the counts of these batches together, zero counts left out. */
export function queueCounts(batches: Counted[]): string {
  return COUNT_WORDS
    .map(([status, word]) => [batches.reduce((sum, batch) => sum + batch.counts[status], 0), word] as const)
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${count(n)} ${word}`)
    .join(" · ");
}

/** "Web sRGB 2048 px · Ultimate Retoucher · 6 photos · 5 done · 1 failed" */
export function batchLine(batch: BatchSummary): string {
  return [batch.name, PROCESSING_NAMES[batch.engine], photosOf(batch.total), queueCounts([batch])].filter(Boolean).join(" · ");
}

const STATE_WORDS: Record<QueueStatus, string> = {
  waiting: "Waiting", working: "Exporting", done: "Done", failed: "Failed", stopped: "Stopped",
};

/** A row's state in one or two words. */
export const stateWord = (status: QueueStatus, engine: EngineId): string =>
  status === "working" && engine === "retouch4me" ? "In cloud" : STATE_WORDS[status];

/** A control that runs rows again, with the engine they run on: it is always the one they were queued for. */
export const retryLabel = (what: "Retry" | "Retry failed", engine: EngineId): string => `${what} with ${PROCESSING_NAMES[engine]}`;

/**
 * Resume starts what is left in the whole app, which may be for both engines. Of the photos that it will send to
 * Retouch4me Cloud it says how many they are and the most they cost.
 */
export function resumeLabel(engines: EngineId[], { photos, credits }: ExportsView["toCloud"]): string {
  if (engines.length === 0) return "Resume";
  const sent = photos === 0 ? "" : ` (${photosOf(photos)}, up to ${count(credits)} ${credits === 1 ? "credit" : "credits"})`;
  return `Resume with ${engines.map((id) => `${PROCESSING_NAMES[id]}${id === "retouch4me" ? sent : ""}`).join(" and ")}`;
}

/** How many rows wait or run. */
export const unfinished = (batches: Counted[]): number =>
  batches.reduce((sum, { counts }) => sum + counts.waiting + counts.working, 0);

/** What is left while the queue is paused: `left` in the whole app, `own` of them in the open session. Pause and Resume are the app's. */
export function pausedLine(left: number, own: number): string {
  const others = left - own;
  const line = `Export paused: ${photosOf(left)} left`;
  if (others <= 0) return `${line}.`;
  const where = others === 1 ? "in another session" : "in other sessions";
  if (own > 0) return `${line}, ${count(others)} of them ${where}.`;
  return `${line}, ${others === 1 ? "" : "all "}${where}.`;
}

/** How many rows Retry failed runs again: the failed and stopped ones. */
export const toRetry = ({ counts }: Counted): number => counts.failed + counts.stopped;

/** How many rows the list has in all: the failed ones, or the whole batch. */
export const shownTotal = (batch: BatchSummary, failedOnly: boolean): number => (failedOnly ? batch.counts.failed : batch.total);

/** The batch's rows in the order they were queued, when the state's newest rows hold all of them; else null: they are loaded in pages. */
export function inState(batch: BatchSummary, recent: QueueItem[], failedOnly: boolean): QueueItem[] | null {
  const rows = recent.filter((item) => item.batchId === batch.batchId).reverse();
  if (rows.length < batch.total) return null;
  return failedOnly ? rows.filter((item) => item.status === "failed") : rows;
}
