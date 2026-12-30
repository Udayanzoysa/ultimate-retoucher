import type { Metadata } from "next";
import { PublicLayout } from "@/components/public-layout";
import { ToolsCatalogClient } from "@/features/marketing/ToolsCatalogClient";

export const metadata: Metadata = {
  title: "Tools",
  alternates: { canonical: "/tools" },
};

export default function ToolsPage() {
  return (
    <PublicLayout variant="homepage">
      <ToolsCatalogClient />
    </PublicLayout>
  );
}
