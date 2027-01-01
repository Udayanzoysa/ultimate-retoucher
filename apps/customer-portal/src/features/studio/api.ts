import { api, apiBinary, apiUpload, ApiError, refused } from "@founders/api-client";
import { decodeBundle, type RetouchBundle } from "./retouch/bundle.ts";
import { engineName, type EngineId } from "./engine/capabilities.ts";
import type { Selection } from "./selection/draft.ts";
import type { DevelopParams } from "./camera-raw/recipe.ts";

export type JobStatus = "queued" | "processing" | "completed" | "failed" | "cancelled" | "needs_review";
export type ProcessingProvider = EngineId;

export const cloudRetouchCode = "CLOUD_RETOUCH";
export const manualAdjustmentCode = "MANUAL_ADJUSTMENTS";
export const blemishRemovalCode = "PIMPLE_BLEMISH_REMOVAL";
export const spotHealingCode = "SPOT_HEALING";
export const developRawCode = "DEVELOP_RAW";
/** Several tools in one job, priced by a quote. */
export const retouchSelectionCode = "RETOUCH_SELECTION";
export type ManualAdjustmentKey =
  | "exposure" | "brilliance" | "highlights" | "shadows" | "contrast" | "brightness" | "blackPoint"
  | "saturation" | "vibrance" | "warmth" | "tint"
  | "sharpness" | "definition" | "noiseReduction" | "vignette";
export type ManualAdjustments = Partial<Record<ManualAdjustmentKey, number>>;
export type HealSpot = { x: number; y: number; radius: number };
type EditingParameters = ManualAdjustments | { spots: HealSpot[] };
/** Live retouch tools: only the sliders that differ from the bundle defaults (whole numbers 0..100), plus `spots` for Fabric. */
export type RetouchParams = Record<string, number | HealSpot[]>;

/** What an old Cloud Retouch job was sent with: ordered tools with strengths. */
export type CloudParams = { tools: { id: string; strength: number; [key: string]: number | string }[] };

export interface StudioImage {
  id: string;
  kind: "original" | "reference" | "output";
  displayName: string;
  width: number | null;
  height: number | null;
  previewUrl: string;
  downloadUrl: string | null;
  /** The file's format, such as "JPEG" or "DNG". */
  format: string;
  /** Set on the original of a Camera RAW photo: the camera, the profiles made for it, and whether the picture is still the camera's JPEG. */
  raw: { camera: { make: string; model: string }; profiles: { id: string; name: string }[]; provisional: boolean } | null;
}

export interface CloudToolSpec {
  id: string;
  name: string;
  strength: { default: number };
  extras: { key: string; label: string; default: number }[];
}

export interface EditingOperation {
  id: string;
  code: string;
  name: string;
  description: string;
  creditCost: number;
  isSimulated: boolean;
  /** The default engine; the page never starts on it by itself when it is the cloud. */
  processingProvider?: ProcessingProvider;
  /** The engines a job of this operation may ask for. */
  providers: ProcessingProvider[];
  localAvailable?: boolean;
  requiresReference: boolean;
  cloudTools?: CloudToolSpec[] | null;
}

export interface EditingJob {
  id: string;
  operationId: string;
  operationCode: string;
  operationName: string;
  creditCost: number;
  isSimulated: boolean;
  processingProvider?: ProcessingProvider;
  /** The engine the job was made for; the same value as `processingProvider`. */
  engine?: EngineId;
  quoteId?: string | null;
  priceVersion?: string;
  batchId?: string | null;
  billingSimulated?: boolean;
  status: JobStatus;
  original: StudioImage;
  reference: StudioImage | null;
  output: StudioImage | null;
  baseJobId?: string | null;
  editBase?: StudioImage | null;
  createdAt: string;
  failureCode?: string | null;
  params?: EditingParameters | DevelopParams | CloudParams | { selection: Selection };
  /** `applied`, `notApplied`: tool ids of a finished selection job. `skinMask`: every setting a saved Skin Mask was made with (slider units), and the scoring version; older masks lack it. */
  resultDetails: { palette?: string[]; adjustment?: string; superseded?: boolean; skinMask?: { sensitivity: number; coverage: number; edgeRefine: number; version: number }; applied?: string[]; notApplied?: { id: string; reason: string }[] };
}

export interface CreditSummary {
  available: number;
  reserved: number;
  lifetimePurchased: number;
  lifetimeUsed: number;
}

export interface JobPage {
  count: number;
  next: string | null;
  previous: string | null;
  results: EditingJob[];
}

export interface JobSubmission {
  operationId: string;
  imageId: string;
  processingProvider: ProcessingProvider;
  expectedCreditCost?: number;
  referenceImageId?: string;
  baseJobId?: string;
  params?: EditingParameters | RetouchParams | DevelopParams;
}

export function isStudioJobId(id: unknown): id is string {
  return typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
}

export function studioJobPath(id: string) {
  return `/workspace/${encodeURIComponent(id)}`;
}

/**
 * A job's name as customers read it. The API's name for an older job of several Premium tools carries the processor's
 * product name; it is shown as a Premium retouch. The API value itself is unchanged.
 */
export function jobName(job: { operationCode?: string; operationName: string }): string {
  return job.operationCode === cloudRetouchCode || job.operationName === "Cloud Retouch" ? "Premium Retouch" : job.operationName;
}

/** The mode a job or tool runs with, as customers read it: Standard or Premium. */
export function processingLabel(value: Pick<EditingOperation, "isSimulated" | "processingProvider">) {
  if (value.processingProvider === "retouch4me") {
    return value.isSimulated ? `${engineName("retouch4me")} (simulated)` : engineName("retouch4me");
  }
  return value.isSimulated ? "Simulated" : engineName("local");
}

export const creditSummaryKey = ["credit-summary"] as const;
export const studioQueries = {
  operations: ["studio-operations"] as const,
  jobs: ["customer-jobs"] as const,
  job: (id: string) => ["customer-job", id] as const,
};

export function getOperations(signal?: AbortSignal) {
  return api<EditingOperation[]>("/editing-operations/", { signal });
}

export function getCreditSummary(signal?: AbortSignal) {
  return api<CreditSummary>("/credits/summary/", { signal });
}

export function getJob(id: string, signal?: AbortSignal) {
  return api<EditingJob>(`/jobs/${encodeURIComponent(id)}/`, { signal });
}

/** A page of the jobs that are in no batch, for “All jobs” and History; a batch’s photos are on its own page. */
export function getUnbatchedJobs(page: number, signal?: AbortSignal) {
  return api<JobPage>(`/jobs/?batch=none&page=${page}&pageSize=24`, { signal });
}

/**
 * Every job of one photo: its versions and its masks, however old. A server that doesn’t know `imageId` answers with
 * other photos’ jobs too; its first page is then enough, as the page picks the photo’s own from it.
 */
export async function getPhotoJobs(imageId: string, signal?: AbortSignal): Promise<EditingJob[]> {
  const jobs = new Map<string, EditingJob>();
  for (let page = 1; ; page += 1) {
    const { results, next } = await api<JobPage>(`/jobs/?imageId=${encodeURIComponent(imageId)}&page=${page}&pageSize=100`, { signal });
    for (const job of results) jobs.set(job.id, job);
    if (!next || results.some((job) => job.original.id !== imageId)) return [...jobs.values()];
  }
}

export function uploadStudioImage(file: File, kind: "original" | "reference", signal?: AbortSignal) {
  const form = new FormData();
  form.set("file", file);
  form.set("kind", kind);
  return apiUpload<StudioImage>("/images/", form, { signal });
}

/** Spot suggestions for a photo; a Camera RAW photo's are found on its development (`baseJobId`, its develop job). */
export function suggestBlemishes(imageId: string, signal?: AbortSignal, baseJobId?: string) {
  return api<{ spots: HealSpot[] }>(`/images/${encodeURIComponent(imageId)}/blemish-suggestions/`, {
    method: "POST",
    signal,
    ...(baseJobId ? { body: { baseJobId } } : {}),
  });
}

export async function getRetouchLayers(
  imageId: string,
  body: { operation: string; spots?: HealSpot[]; referenceImageId?: string; baseJobId?: string },
  signal?: AbortSignal,
): Promise<RetouchBundle> {
  const buffer = await apiBinary(`/images/${encodeURIComponent(imageId)}/retouch-layers/`, {
    method: "POST",
    body,
    signal,
  });
  return decodeBundle(buffer);
}

export function submitStudioJob(body: JobSubmission, idempotencyKey: string) {
  return api<EditingJob>("/jobs/", { method: "POST", body, idempotencyKey });
}

export function isJobActive(job: EditingJob | undefined) {
  return job?.status === "queued" || job?.status === "processing";
}

export interface UploadProgress {
  id: string;
  size: number;
  received: number;
  chunkSize: number;
}

/** Starts a staged upload of a large file; the server answers with the piece size and what it holds already. */
export function startUpload(name: string, size: number, signal?: AbortSignal) {
  return api<UploadProgress>("/images/uploads/", { method: "POST", body: { name, size }, signal });
}

/**
 * Sends one piece at `offset`. A 409 `upload_out_of_step` carries the server's `received`, which the shared client drops,
 * so this reads the answer itself and throws an `ApiError` whose `fieldErrors` is `{ received }`.
 */
export async function sendChunk(id: string, offset: number, chunk: Blob, signal?: AbortSignal): Promise<{ received: number }> {
  const { csrfToken } = await api<{ csrfToken: string }>("/auth/csrf/", { signal });
  const form = new FormData();
  form.set("offset", String(offset));
  form.set("chunk", chunk, "chunk");
  let response: Response;
  try {
    response = await fetch(`/api/v1/images/uploads/${encodeURIComponent(id)}/chunks/`, {
      method: "POST",
      body: form,
      headers: { Accept: "application/json", "X-CSRFToken": csrfToken },
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(0, "network_error", "Could not connect to the studio API. Please try again.");
  }
  const payload = response.headers.get("content-type")?.includes("application/json")
    ? await response.json().catch(() => undefined)
    : undefined;
  if (response.ok) {
    if (typeof payload?.received !== "number") {
      throw new ApiError(response.status, "unexpected_response", "The API returned an unexpected response.");
    }
    return { received: payload.received };
  }
  const fieldErrors = response.status === 409 && typeof payload?.received === "number"
    ? { received: payload.received }
    : payload?.fieldErrors;
  throw refused(new ApiError(
    response.status,
    payload?.code ?? "request_failed",
    payload?.message ?? "The request could not be completed. Please try again.",
    fieldErrors,
  ));
}

export function completeUpload(id: string, signal?: AbortSignal) {
  return api<StudioImage>(`/images/uploads/${encodeURIComponent(id)}/complete/`, { method: "POST", signal });
}

export function cancelJob(id: string, signal?: AbortSignal) {
  return api<EditingJob>(`/jobs/${encodeURIComponent(id)}/cancel/`, { method: "POST", signal });
}
