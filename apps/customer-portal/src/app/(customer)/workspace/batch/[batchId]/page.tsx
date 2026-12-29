import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isStudioJobId } from "@/features/studio/api";
import { BatchPage } from "@/features/studio/batch/batch-page";

export const metadata: Metadata = { title: "Batch" };

type BatchRoute = { params: Promise<{ batchId: string }> };

export default async function StudioBatchPage({ params }: BatchRoute) {
  const { batchId } = await params;
  // Batches are named by the same kind of id as jobs.
  if (!isStudioJobId(batchId)) notFound();
  return <BatchPage key={batchId} batchId={batchId} />;
}
