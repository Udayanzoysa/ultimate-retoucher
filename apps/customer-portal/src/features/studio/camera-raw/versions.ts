import { developRawCode, type EditingJob } from "../api.ts";
import { profileName, recipeOf, SECTION_WORDS } from "./recipe.ts";

export function isDevelopJob(job: EditingJob | undefined): boolean {
  return job?.operationCode === developRawCode;
}

/** "Camera RAW · <profile name>", for example "Camera RAW · Neutral". */
export function developName(job: EditingJob): string {
  const profile = recipeOf(job)?.recipe.profile ?? "neutral";
  const name = profile === "neutral" ? SECTION_WORDS.neutral : profileName(job.original.raw?.profiles ?? [], profile);
  return `${SECTION_WORDS.section} · ${name}`;
}

const time = (job: EditingJob) => Date.parse(job.createdAt) || 0;

function isShownDevelop(job: EditingJob): boolean {
  return isDevelopJob(job) && job.status === "completed" && job.resultDetails.superseded !== true;
}

/** The photo's newest completed develop that still has its bytes. Of two made at the same moment, the first in the list counts. */
export function currentDevelop(jobs: readonly EditingJob[], photoId: string | undefined): EditingJob | undefined {
  return jobs
    .filter((job) => job.original.id === photoId && isShownDevelop(job))
    .reduce<EditingJob | undefined>((newest, job) => (newest && time(newest) >= time(job) ? newest : job), undefined);
}

/**
 * The photo's newest develop job that is not superseded, whatever else became of it (a superseded one's picture is
 * gone). Of two made at the same moment, the first in the list counts.
 */
function newestDevelop(jobs: readonly EditingJob[], photoId: string): EditingJob | undefined {
  return jobs
    .filter((job) => job.original.id === photoId && isDevelopJob(job) && job.resultDetails.superseded !== true)
    .reduce<EditingJob | undefined>((newest, job) => (newest && time(newest) >= time(job) ? newest : job), undefined);
}

/**
 * One card per RAW photo: for each photo only its newest completed develop stays (cancelled, failed, superseded and
 * older develops go); a photo with none keeps its newest develop that is not superseded whatever its state, so a running
 * or failed development can still be opened (a photo whose develops here are all superseded has its card on an earlier
 * page). Every other job stays, in its place.
 */
export function collapseDevelops(jobs: readonly EditingJob[]): EditingJob[] {
  const newest = new Map<string, EditingJob | undefined>();
  return jobs.filter((job) => {
    if (!isDevelopJob(job)) return true;
    const photoId = job.original.id;
    if (!newest.has(photoId)) newest.set(photoId, currentDevelop(jobs, photoId) ?? newestDevelop(jobs, photoId));
    return newest.get(photoId) === job;
  });
}
