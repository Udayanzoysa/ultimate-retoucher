import { api } from "@founders/api-client";
import type { JobStatus } from "../api.ts";
import type { EngineId } from "../engine/capabilities.ts";
import type { Selection } from "../selection/draft.ts";

export type BatchCounts = Record<JobStatus | "total", number>;

/** A batch as the server counts it: one small answer, however many photos it holds. */
export interface BatchSummary {
  id: string;
  name: string;
  engine: EngineId;
  engineName: string;
  selection: Selection;
  paused: boolean;
  cancelled: boolean;
  createdAt: string;
  counts: BatchCounts;
  credits: { held: number; charged: number; released: number };
  firstFinishedAt: string | null;
  lastFinishedAt: string | null;
  billingSimulated: boolean;
  /** Only in the answer to “Retry failed”, which goes in steps; an older server sends none. */
  retry?: RetryStep;
}

/** One step of a retry: jobs it made, failed photos it did not try yet, and why it stopped early. */
export interface RetryStep {
  started: number;
  left: number;
  refusal: { code: string; message: string } | null;
}

export interface BatchRow {
  id: string;
  imageId: string;
  name: string;
  status: JobStatus;
  failureCode: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  outputId: string | null;
}

export interface AddedPhoto {
  imageId: string;
  status: "created" | "existing" | "refused";
  jobId: string | null;
  code?: string | null;
  message?: string | null;
}

export type RowFilter = "all" | JobStatus;

export const rowsPerPage = 50;
export const batchesPerPage = 20;

export const batchKeys = {
  lists: ["studio-batches"] as const,
  list: (page: number) => ["studio-batches", page] as const,
  summary: (id: string) => ["studio-batch", id] as const,
  rows: (id: string, filter: RowFilter, page: number) => ["studio-batch-rows", id, filter, page] as const,
};

const path = (id: string) => `/batches/${encodeURIComponent(id)}/`;

export function createBatch(body: { name: string; quoteId: string; selection: Selection }) {
  return api<BatchSummary>("/batches/", { method: "POST", body });
}

export function getBatches(page: number, signal?: AbortSignal) {
  return api<{ count: number; results: BatchSummary[] }>(`/batches/?page=${page}&pageSize=${batchesPerPage}`, { signal });
}

export function getBatch(id: string, signal?: AbortSignal) {
  return api<BatchSummary>(path(id), { signal });
}

export function getBatchRows(id: string, filter: RowFilter, page: number, signal?: AbortSignal) {
  const status = filter === "all" ? "" : `status=${filter}&`;
  return api<{ count: number; results: BatchRow[] }>(`${path(id)}jobs/?${status}page=${page}&pageSize=${rowsPerPage}`, { signal });
}

export async function addPhotos(id: string, imageIds: string[], signal?: AbortSignal): Promise<AddedPhoto[]> {
  return (await api<{ results: AddedPhoto[] }>(`${path(id)}photos/`, { method: "POST", body: { imageIds }, signal })).results;
}

export type BatchAction = "pause" | "resume" | "cancel";

export function changeBatch(id: string, action: BatchAction) {
  return api<BatchSummary>(`${path(id)}${action}/`, { method: "POST" });
}

export function retryFailed(id: string, quoteId: string) {
  return api<BatchSummary>(`${path(id)}retry-failed/`, { method: "POST", body: { quoteId } });
}
