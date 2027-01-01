/** What stands where the picture of a replaced result was. */
export const replacedWords = "Replaced by a newer version";

/**
 * True for a Camera RAW result that a newer one replaced: the server deleted its file, so its picture and its download
 * are gone. The Studio page of the job still opens and leads to the newest one.
 */
export function isReplaced(job: { resultDetails?: { superseded?: boolean } | null }): boolean {
  return job.resultDetails?.superseded === true;
}
