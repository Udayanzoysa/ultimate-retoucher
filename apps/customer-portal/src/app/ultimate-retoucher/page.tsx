import type { Metadata } from "next";
import { PublicLayout } from "@/components/public-layout";
import { UltimateRetoucherView } from "@/features/marketing/UltimateRetoucherView";

export const metadata: Metadata = {
  title: "Ultimate Retoucher — Desktop & Mac",
  alternates: { canonical: "/ultimate-retoucher" },
};

export default function UltimateRetoucherDownload() {
  return (
    <PublicLayout primary="download" variant="homepage">
      <UltimateRetoucherView />
    </PublicLayout>
  );
}
