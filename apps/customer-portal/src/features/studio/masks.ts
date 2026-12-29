import { isJobActive, type EditingJob } from "./api.ts";
import { savesMask } from "./retouch/tools/index.ts";

/**
 * Skin masks are jobs of a photo, but not versions of it: a mask is a selection, always made from the original upload,
 * so it is never listed as a version, shown as the version on screen or built on.
 */
export function isMaskJob(job: EditingJob | undefined): boolean {
  return savesMask(job?.operationCode);
}

/** The versions of a photo in a job list: its edits, without its masks. */
export function photoVersions(jobs: readonly EditingJob[], photoId: string | undefined): EditingJob[] {
  return jobs.filter((job) => job.original.id === photoId && !isMaskJob(job));
}

/** The photo's newest mask job, whatever became of it. Of two copies of the same job, the first in the list counts. */
export function newestMask(jobs: readonly EditingJob[], photoId: string | undefined): EditingJob | undefined {
  return jobs.filter((job) => job.original.id === photoId && isMaskJob(job)).reduce<EditingJob | undefined>(
    (newest, job) => newest && Date.parse(newest.createdAt) >= Date.parse(job.createdAt) ? newest : job, undefined);
}

/** The photo's current mask: its newest finished mask job. */
export function currentMask(jobs: readonly EditingJob[], photoId: string | undefined): EditingJob | undefined {
  return newestMask(jobs.filter((job) => job.status === "completed" && job.output), photoId);
}

/**
 * The mask a page shows, with its settings and its download. A page opened by a mask's own link is about that mask,
 * finished or not, until a mask saved there has finished (`saved`); anywhere else it is the photo's current mask.
 */
export function shownMask(
  jobs: readonly EditingJob[], photoId: string | undefined, opened: EditingJob | undefined, saved: EditingJob | undefined,
): EditingJob | undefined {
  if (opened && (!saved || saved.id === opened.id)) return opened;
  return currentMask(saved ? [saved, ...jobs] : jobs, photoId);
}

/**
 * The mask job whose progress and end a page tells. Once it follows one (`followed`: saved there, or found running), it
 * stays with it to the end. By itself it starts with its own mask, opened by its link, unless that one was finished
 * already; a page that isn't a mask's own takes the photo's newest mask while it is still running.
 */
export function maskToFollow(
  followed: EditingJob | undefined, opened: EditingJob | undefined, jobs: readonly EditingJob[], photoId: string | undefined,
): EditingJob | undefined {
  if (followed && (opened || isJobActive(followed))) return followed;
  if (opened) return opened.status === "completed" ? undefined : opened;
  const newest = newestMask(followed ? [followed, ...jobs] : jobs, photoId);
  return isJobActive(newest) ? newest : followed;
}

/**
 * What there is to say about the followed mask job. A running one is "lost" while its status can't be read: it may have
 * ended, so it must not hold up the next save. How it ended is said until the customer moves on (`told`), not again after.
 */
export function maskState(
  job: EditingJob | undefined, { told, unreadable }: { told: boolean; unreadable: boolean },
): "running" | "lost" | "saved" | "failed" | undefined {
  if (isJobActive(job)) return unreadable ? "lost" : "running";
  if (!job || told) return undefined;
  if (job.status === "completed") return "saved";
  return job.status === "failed" || job.status === "cancelled" ? "failed" : undefined;
}

/**
 * The settings a mask was saved with. The server records every setting it made the mask with (`resultDetails.skinMask`),
 * and those win; an older mask has only its params, where the ones at their default are left out. The view (`look`) is
 * not part of the mask, so it always comes from the params.
 */
export function maskSettings(mask: EditingJob | undefined): Record<string, number> {
  const params = Object.fromEntries(Object.entries(mask?.params ?? {}).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
  const made: unknown = mask?.resultDetails?.skinMask;
  if (!made || typeof made !== "object") return params;
  // Field by field: a partial or malformed record can neither blank a setting nor pass a string through.
  const settings = { ...params };
  for (const key of ["sensitivity", "coverage", "edgeRefine"] as const) {
    const value = (made as Record<string, unknown>)[key];
    if (typeof value === "number" && Number.isFinite(value)) settings[key] = value;
  }
  return settings;
}

/** The line under Save mask: saving (submitted, queued or processing), then saved. */
export function maskSaveStatus({ busy, saved }: { busy: boolean; saved: boolean }): string | undefined {
  if (busy) return "Saving mask…";
  return saved ? "Mask saved." : undefined;
}

/** Why a mask couldn’t be saved, as one sentence: the reason follows a colon, so it starts in lower case. */
export function maskSaveError(reason: string | undefined): string | undefined {
  if (!reason) return undefined;
  // A word in capitals (an initialism) keeps them.
  const lower = /^[A-Z][^A-Z]/.test(reason) ? reason[0].toLowerCase() + reason.slice(1) : reason;
  return `Couldn’t save the mask: ${lower}${/[.!?]$/.test(lower) ? "" : "."}`;
}
