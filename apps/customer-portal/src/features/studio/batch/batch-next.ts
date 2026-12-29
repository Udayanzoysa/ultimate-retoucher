import type { BatchSummary } from "./batch-api.ts";
import type { RunState } from "./batch-run.ts";

/**
 * What the page offers once no uploads run. `continue`: photos in this tab still have to go to the batch. `missing`:
 * photos were chosen that are neither in the batch nor in this tab. `empty`: the batch has no photos.
 */
export type NextStep = "none" | "continue" | "missing" | "empty";

export function nextStep(
  { counts, cancelled }: Pick<BatchSummary, "counts" | "cancelled">,
  uploads: Pick<RunState, "left" | "toAdd" | "refused" | "closed"> & { running: boolean; chosen: number },
): NextStep {
  if (cancelled || uploads.running || uploads.closed) return "none";
  if (uploads.left || uploads.toAdd) return "continue";
  if (counts.total + uploads.refused.length < uploads.chosen) return "missing";
  return counts.total ? "none" : "empty";
}
