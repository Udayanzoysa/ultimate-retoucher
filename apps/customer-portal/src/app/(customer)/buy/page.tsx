import type { Metadata } from "next";
import { Buy } from "@/features/buy/buy";
export const metadata: Metadata = { title: "Buy credits and licences" };
export default function BuyPage() { return <Buy />; }
