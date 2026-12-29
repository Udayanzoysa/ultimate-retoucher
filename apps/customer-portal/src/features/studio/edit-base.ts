import { blemishRemovalCode, type EditingJob, type StudioImage } from "./api.ts";
import { isDevelopJob } from "./camera-raw/versions.ts";
import { isMaskJob } from "./masks.ts";
import { savesMask } from "./retouch/tools/index.ts";

/**
 * What the next edit starts from: a base edit (its output is the image to edit) or, without `baseJobId`, the original.
 * A Camera RAW photo is never edited from its original: it always names a base, its development or an edit on it.
 * `image` is undefined when there is no job, when a base is named but its image is missing (show it as unavailable),
 * or when a Camera RAW photo has no development yet.
 */
export type EditBase = { baseJobId?: string; image: StudioImage | undefined };

const manualAdjustmentCode = "MANUAL_ADJUSTMENTS";
const spotHealingCode = "SPOT_HEALING";
const fabricRetouchingCode = "FABRIC_RETOUCHING";

/** A Camera RAW photo: the job's own photo when there is a job, else the develop's. */
function isRaw(job: EditingJob | undefined, develop: EditingJob | undefined): boolean {
  return Boolean(job ? job.original.raw : develop?.original.raw);
}

/**
 * Where an edit starts when it builds on no version: the original upload, or for a Camera RAW photo its development
 * (`develop`, the photo's current develop job), never the RAW itself. Without a development there is nothing to edit yet.
 */
function originalBase(job: EditingJob | undefined, develop: EditingJob | undefined): EditBase {
  if (!isRaw(job, develop)) return { image: job?.original };
  return develop ? { baseJobId: develop.id, image: develop.output ?? undefined } : { image: undefined };
}

/** The image this job itself was edited from: its own base, or the original (a Camera RAW photo's development). */
function ownBase(job: EditingJob, develop: EditingJob | undefined): EditBase {
  return job.baseJobId ? { baseJobId: job.baseJobId, image: job.editBase ?? undefined } : originalBase(job, develop);
}

/**
 * A completed, non-simulated, local edit with an output is built on. A failed or cancelled edit keeps its own base,
 * so a retry processes the same input. Anything else, or `startFromOriginal`, starts from the original. A Skin Mask job
 * is a black-and-white picture, not an edit, so whatever its status it is never built on. A Camera RAW photo has no
 * original to start from: `startFromOriginal` is ignored and the fallback is its development (`develop`); a superseded
 * develop has lost its bytes, so it is not built on either.
 */
export function editBase(job: EditingJob | undefined, startFromOriginal: boolean, develop?: EditingJob): EditBase {
  const fromOriginal = startFromOriginal && !isRaw(job, develop);
  if (!job || fromOriginal || isMaskJob(job)) return originalBase(job, develop);
  if (job.status === "completed" && !job.isSimulated && job.processingProvider !== "retouch4me" && job.output
    && !(isDevelopJob(job) && job.resultDetails.superseded === true)) {
    return { baseJobId: job.id, image: job.output };
  }
  if (job.status === "failed" || job.status === "cancelled") return ownBase(job, develop);
  return originalBase(job, develop);
}

/**
 * Re-editing tools re-open the version on screen with its saved values, so on their own version they start from
 * that version's own base rather than stacking the same values again. Elsewhere they build like any tool.
 */
function reEditBase(code: string, job: EditingJob | undefined, startFromOriginal: boolean, develop: EditingJob | undefined): EditBase {
  if (job?.operationCode !== code) return editBase(job, startFromOriginal, develop);
  return startFromOriginal && !isRaw(job, develop) ? { image: job.original } : ownBase(job, develop);
}

/** Manual Adjustments: on a manual version, re-edit it from its own base. */
export function manualEditBase(job: EditingJob | undefined, startFromOriginal: boolean, develop?: EditingJob): EditBase {
  return reEditBase(manualAdjustmentCode, job, startFromOriginal, develop);
}

/**
 * Spot Heal: on a Spot Heal version, keep refining that version's own base. It also refines a completed Blemish
 * result from either provider (Retouch4me included), as the Blemish → Spot Heal flow always has.
 */
export function spotEditBase(job: EditingJob | undefined, startFromOriginal: boolean, develop?: EditingJob): EditBase {
  if ((!startFromOriginal || isRaw(job, develop)) && job?.operationCode === blemishRemovalCode && job.status === "completed"
    && !job.isSimulated && job.output) {
    return { baseJobId: job.id, image: job.output };
  }
  return reEditBase(spotHealingCode, job, startFromOriginal, develop);
}

/** Fabric: on a Fabric version, re-edit it from its own base (its saved marks are preloaded); elsewhere build on it. */
export function fabricEditBase(job: EditingJob | undefined, startFromOriginal: boolean, develop?: EditingJob): EditBase {
  return reEditBase(fabricRetouchingCode, job, startFromOriginal, develop);
}

/**
 * What the chosen tool starts from. The Skin Mask always looks at the original upload, whatever version is on screen:
 * on a Camera RAW photo that is its development.
 */
export function toolEditBase(
  code: string | undefined, job: EditingJob | undefined, startFromOriginal: boolean, develop?: EditingJob,
): EditBase {
  if (savesMask(code)) return originalBase(job, develop);
  return code === fabricRetouchingCode ? fabricEditBase(job, startFromOriginal, develop) : editBase(job, startFromOriginal, develop);
}
