import type { Metadata } from "next";
import { Credits } from "@/features/credits/credits";
export const metadata: Metadata = { title: "Credits" };
export default function CreditsPage() { return <Credits />; }
