import type { EditingJob } from "./api.ts";
import { developFailure } from "./camera-raw/develop-state.ts";

// The job failed, but its credits did not fit its end: the server released nothing and staff check them by hand.
const unsettled = "settlement_mismatch";

// For a failed job, which is settled unless its code is `unsettled`: the other words about support are for a job that needs review.
const notConfirmed = "Retouch4me Cloud did not confirm this photo. It was not charged.";

const failures: Record<string, string> = {
  [unsettled]: "This photo was not finished. Its credits need a check by our team, so please contact support.",
  no_face_found: "No clear face was found in this photo.",
  no_face: "No face found in this photo.",
  no_blemishes_found: "No blemishes were found to heal. Open Advanced mode to mark spots with Spot Heal.",
  local_retouch_unavailable: "Ultimate Retoucher processing is unavailable right now. Try again shortly.",
  retouch4me_quota: "Retouch4me Cloud is not available right now. Your credit was returned.",
  retouch4me_submit_uncertain: notConfirmed,
  retouch4me_result_overdue: notConfirmed,
  retouch4me_result_unreadable: notConfirmed,
  retouch4me_submit_unconfirmed: "Retouch4me Cloud did not take this photo. It was not charged. Start it again.",
  pro_required: "Retouch4me Cloud is part of Pro. This photo was not processed and not charged.",
  worker_retry_exhausted: "This photo could not be processed. It was not charged.",
  nothing_to_retouch: "The ticked tools found nothing to change in this photo.",
  ...Object.fromEntries(["raw_unsupported", "raw_corrupt", "raw_too_large", "raw_profile", "raw_failed"]
    .map((code) => [code, developFailure(code).text])),
};

/** What follows the reason on an ended job: whether its credits came back. */
export function releasedWords({ creditCost, failureCode }: Pick<EditingJob, "creditCost" | "failureCode">): string {
  return creditCost > 0 && failureCode !== unsettled ? " Your reserved credits were released." : "";
}

/** Why a job that ended without a result did. */
export function jobProblem(job: Pick<EditingJob, "status" | "failureCode">): string {
  return job.status === "failed" ? failures[job.failureCode ?? ""] ?? "Processing failed." : "This edit was cancelled.";
}
