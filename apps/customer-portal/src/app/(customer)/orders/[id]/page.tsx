import type { Metadata } from "next";
import { OrderView } from "@/features/buy/order";
export const metadata: Metadata = { title: "Your order" };
export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OrderView id={id} />;
}
