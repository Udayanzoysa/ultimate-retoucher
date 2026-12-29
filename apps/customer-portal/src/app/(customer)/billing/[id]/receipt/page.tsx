import type { Metadata } from "next";
import { Receipt } from "@/features/billing/receipt";
export const metadata: Metadata = { title: "Receipt" };
export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Receipt id={id} />;
}
