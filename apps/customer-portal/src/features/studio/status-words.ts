import type { JobStatus } from "./api.ts";

const labels: Record<JobStatus, string> = {
  queued: "Queued",
  processing: "Processing",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
  needs_review: "Needs review",
};

/** Every status a job can have, in the order a filter lists them. */
export const jobStatuses = Object.keys(labels) as JobStatus[];

/** A job's status as people read it. The server may know one that this page does not. */
export function statusLabel(status: string): string {
  return labels[status as JobStatus] ?? status.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
}
