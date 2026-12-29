import type { EditingJob, StudioImage } from "../api.ts";
import { DEFAULT_RECIPE, developParams, recipeOf, type DevelopParams } from "./recipe.ts";

export type RawStage = "uploading" | "developing" | "ready" | "replaced" | "failed";

/**
 * Where a RAW photo stands: uploading while its file goes up, developing until its develop job completes (a RAW photo
 * with no job yet is about to have one), ready once it has, replaced when a newer development took its place (its
 * picture is gone), failed when the job failed or was cancelled. Null when the
 * original is not RAW. `job` is the photo's newest develop job; `photo` names the original when there is no job to
 * read it from.
 */
export function rawStage(input: { uploading: boolean; job: EditingJob | undefined; photo?: StudioImage }): RawStage | null {
  const { uploading, job, photo } = input;
  if (uploading) return "uploading";
  const original = job?.original ?? photo;
  if (!original?.raw) return null;
  if (!job) return "developing";
  if (job.status === "completed") return job.resultDetails.superseded === true ? "replaced" : "ready";
  if (job.status === "failed" || job.status === "cancelled" || job.status === "needs_review") return "failed";
  return "developing";
}

/** The words for a failed develop, and whether trying again can help. */
export function developFailure(code: string | null | undefined): { text: string; retry: boolean } {
  switch (code) {
    case "raw_unsupported": return { text: "Ultimate Retoucher can’t develop this RAW file yet.", retry: false };
    case "raw_corrupt": return { text: "This RAW file is damaged or incomplete.", retry: false };
    case "raw_too_large": return { text: "This RAW file is larger than Studio can develop.", retry: false };
    case "raw_profile": return { text: "This profile isn’t made for this camera. Neutral is used.", retry: true };
    default: return { text: "Developing failed. Try again.", retry: true };
  }
}

/** A counter for develop requests: a result tagged with an older number than the newest is stale and is dropped. */
export function developSequence(): { next(): number; isCurrent(seq: number): boolean } {
  let latest = 0;
  return {
    next() {
      latest += 1;
      return latest;
    },
    isCurrent(seq) {
      return seq === latest;
    },
  };
}

/**
 * The settings the Camera RAW controls show: a newer request's while it is on its way or failed, else the page's own
 * develop job's, else the newest request's, else the photo's current development's (a tool version after a reload),
 * else the engine's default.
 */
export function shownDevelopParams(input: {
  askedNewer: boolean; asked: DevelopParams | null; page: EditingJob | undefined; development: EditingJob | undefined;
}): DevelopParams {
  const { askedNewer, asked, page, development } = input;
  return (askedNewer ? asked : null) ?? recipeOf(page) ?? asked ?? recipeOf(development) ?? developParams(DEFAULT_RECIPE, "srgb");
}

/**
 * The develop job a stale develop page (asked for here, with a newer request since) moves to: the newest request's, once
 * it was answered with a job and did not fail. Null when the page should stay.
 */
export function catchUpJob(
  session: { latest: number; answered: number; answeredJob: string | null; failed: boolean },
  page: { jobId: string; sequence: number | undefined },
): string | null {
  if (page.sequence === undefined || page.sequence === session.latest) return null;
  if (session.answered !== session.latest || session.failed || !session.answeredJob) return null;
  return session.answeredJob === page.jobId ? null : session.answeredJob;
}
