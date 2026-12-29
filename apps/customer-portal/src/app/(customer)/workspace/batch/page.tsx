import type { Metadata } from "next";
import { BatchList } from "@/features/studio/batch/batch-list";

export const metadata: Metadata = { title: "Batches" };

export default function BatchesPage() {
  return <BatchList />;
}
