import { manualAdjustmentCode, type EditingJob, type ManualAdjustments } from "./api.ts";

const neutral: ManualAdjustments = {};

/** Sliders are numbers by name; the settings of every other kind of job hold a list or an object. */
function isAdjustments(params: NonNullable<EditingJob["params"]>): params is ManualAdjustments {
  return Object.values(params).every((value) => typeof value === "number");
}

/** The sliders a manual adjustment job was made with; all neutral for any other job. */
export function savedAdjustments(job: Pick<EditingJob, "operationCode" | "params"> | undefined): ManualAdjustments {
  return job?.operationCode === manualAdjustmentCode && job.params && isAdjustments(job.params) ? job.params : neutral;
}
