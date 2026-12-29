import type { BatchCounts, BatchSummary } from "../batch-api.ts";

/** For tests only: a batch with these counts, the rest 0, and the total their sum. */
export function summary(counts: Partial<Omit<BatchCounts, "total">>): BatchSummary {
  const all = { queued: 0, processing: 0, completed: 0, failed: 0, cancelled: 0, needs_review: 0, ...counts };
  return {
    id: "b1", name: "Wedding", engine: "local", engineName: "Ultimate Retoucher",
    selection: { v: 1, engine: "local", tools: [{ id: "heal", amount: 100 }] },
    paused: false, cancelled: false, createdAt: "2026-12-27T10:00:00Z",
    counts: { ...all, total: Object.values(all).reduce((sum, count) => sum + count, 0) },
    credits: { held: 0, charged: 0, released: 0 }, firstFinishedAt: null, lastFinishedAt: null, billingSimulated: true,
  };
}
