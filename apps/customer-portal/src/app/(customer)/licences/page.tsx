import type { Metadata } from "next";
import { Licences } from "@/features/licences/licences";
export const metadata: Metadata = { title: "Licences" };
export default function LicencesPage() { return <Licences />; }
