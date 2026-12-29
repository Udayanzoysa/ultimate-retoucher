import { api } from "@founders/api-client";
import type { EditingJob } from "../api.ts";
import type { EngineId } from "../engine/capabilities.ts";
import type { Selection } from "./draft.ts";

/** A price the server holds for a selection; a job names it, and the server refuses it once it no longer fits. */
export interface Quote {
  id: string;
  engine: EngineId;
  engineName: string;
  plan: "free" | "pro";
  priceVersion: string;
  unitCredits: number;
  photoCount: number;
  totalCredits: number;
  simulated: boolean;
  balance: number;
  enough: boolean;
  expiresAt: string;
  tools: { id: string; [key: string]: unknown }[];
  skipped: { id: string; reason: string }[];
}

export function createQuote(selection: Selection, photoCount: number) {
  return api<Quote>("/quotes/", { method: "POST", body: { selection, photoCount } });
}

/** `baseJobId`: a Camera RAW photo's development, never sent for any other photo. */
export function submitSelection({ operationId, imageId, quoteId, selection, baseJobId, key }: {
  operationId: string; imageId: string; quoteId: string; selection: Selection; baseJobId?: string; key: string;
}) {
  return api<EditingJob>("/jobs/", {
    method: "POST", body: { operationId, imageId, quoteId, params: { selection }, ...(baseJobId ? { baseJobId } : {}) }, idempotencyKey: key,
  });
}
