import type { Engine, Job, JobStatus, ReconcileAction } from "../../shared/contracts.ts";
import { simulatedBilling } from "../../shared/format.ts";
import { canReconcile, type StaffRole } from "../../shared/roles.ts";

export const jobStatusFilters = ["all", "queued", "processing", "needs_review", "completed", "failed", "cancelled"] as const;

export const jobStatusLabels: Record<JobStatus, string> = {
  queued: "Queued",
  processing: "Processing",
  needs_review: "Needs review",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};

export const jobsPath = (page: number, status: string) => `/admin/jobs/?page=${page}&status=${encodeURIComponent(status)}`;

const engineNames: Record<Engine, string> = { local: "Ultimate Retoucher", retouch4me: "Retouch4me Cloud" };

export const engineName = (engine: Engine | null | undefined): string => (engine && engineNames[engine]) || "—";

/** The first block of a batch id is enough to tell batches apart in a table; the job page shows it whole. */
export const batchWords = (batchId: string | null | undefined): string => batchId ? batchId.slice(0, 8) : "—";

/** A job’s cost, marked while `admin/stats/` says billing is simulated. */
export function jobCostWords(credits: number, stats: { billingSimulated?: boolean } | undefined): string {
  const { note } = simulatedBilling(stats ?? {});
  return `${credits} ${credits === 1 ? "credit" : "credits"}${note ? ` · ${note}` : ""}`;
}

/** The only error where sending again is safe to offer: we don't know whether the vendor took the photo. */
const UNCERTAIN = "retouch4me_submit_uncertain";

/** The server writes the same code in both fields; an old answer may have only `failureCode`. */
export const jobErrorCode = (job: { errorCode?: string | null; failureCode?: string | null }): string => job.errorCode || job.failureCode || "—";

/** A failed job whose hold did not fit its end: the server released nothing. */
const unsettled = "The job ended, but its credits were not released: they need a check by hand.";

/** What an error code means for staff, where the code alone would mislead; null for the others. */
export const jobErrorWords = (errorCode: string): string | null => errorCode === "settlement_mismatch" ? unsettled : null;

const reviewReasons: Record<string, string> = {
  [UNCERTAIN]: "Retouch4me Cloud may or may not have this job: its answer never arrived.",
  retouch4me_result_overdue: "Retouch4me Cloud accepted this job, but its result is late.",
  retouch4me_result_unreadable: "Retouch4me Cloud accepted this job, but its result could not be read.",
};

/** Why the job waits for a person, and what that means for the customer’s credits. */
export const settleWords = (errorCode: string | null | undefined): string =>
  `${reviewReasons[errorCode ?? ""] ?? "This job stopped and a person has to settle it."} The customer’s credits stay held until this is settled.`;

export function reconcileActions(role: StaffRole, job: Pick<Job, "status" | "errorCode">): ReconcileAction[] {
  if (job.status !== "needs_review" || !canReconcile(role)) return [];
  return job.errorCode === UNCERTAIN ? ["attach", "resend", "release"] : ["attach", "release"];
}

export const reconcileWords: Record<ReconcileAction, { button: string; title: string; description: string; confirm: string; done: string; danger?: boolean }> = {
  attach: {
    button: "Attach a vendor job id", title: "Attach a vendor job id?", confirm: "Attach",
    description: "The job follows this vendor job from now on. Check that the id belongs to this photo.",
    done: "The vendor job id is attached.",
  },
  resend: {
    button: "Send again with the same key", title: "Send again with the same key?", confirm: "Send again",
    description: "The same photo and settings are sent to Retouch4me Cloud under the same key.",
    done: "The job will be sent again with the same key.",
  },
  release: {
    button: "Fail and return the credits", title: "Fail this job and return the credits?", confirm: "Fail and return",
    description: "The job ends as failed and the customer’s held credits are returned. This can’t be undone.",
    done: "The job is failed and the credits are returned.", danger: true,
  },
};

/** What of the job row that comes back the line after an action reads. */
export type ReconcileAnswer = { status?: string; errorCode?: string | null; failureCode?: string | null };

/** The line after a reconcile action, with the job’s new status when the server’s answer gives one. */
export function reconcileDoneWords(action: ReconcileAction, answer: ReconcileAnswer | null | undefined): string {
  const status = jobStatusLabels[answer?.status as JobStatus];
  const notReleased = action === "release" && answer ? jobErrorWords(jobErrorCode(answer)) : null;
  const done = notReleased ?? reconcileWords[action].done;
  return status ? `${done} The job is now: ${status}.` : done;
}

export function parseVendorJobId(text: string): { id: string } | { problem: string } {
  const id = text.trim();
  if (!id) return { problem: "Write the vendor job id." };
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return { problem: "A vendor job id has only letters, digits, _ and -." };
  if (id.length > 255) return { problem: "This id is too long. A vendor job id has at most 255 characters." };
  return { id };
}
