import type { Metadata } from "next";
import { BatchNew } from "@/features/studio/batch/batch-new";

export const metadata: Metadata = { title: "New Batch" };

export default function NewBatchPage() {
  return <BatchNew />;
}
