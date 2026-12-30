import type { Metadata } from "next";
import { PublicLayout } from "@/components/public-layout";
import { FaqAccordion } from "@/features/marketing/FaqAccordion";
import { FreeAccessShowcase } from "@/features/marketing/FreeAccessShowcase";
import { HeroShowcase } from "@/features/marketing/HeroShowcase";
import { LiveToolSection } from "@/features/marketing/LiveToolSection";
import { PartnersAndTestimonials } from "@/features/marketing/PartnersAndTestimonials";
import { PricingSection } from "@/features/marketing/PricingSection";
import { ResultsShowcase } from "@/features/marketing/ResultsShowcase";
import styles from "@/features/marketing/homepage.module.css";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  openGraph: {
    title: "Ultimate Retoucher",
    description: "Adjust color and light, retouch portraits, and compare edits before downloading.",
    images: ["/studio-preview.webp"],
  },
};

export default function HomePage() {
  return (
    <PublicLayout variant="homepage">
      <div className={styles.homepage}>
        <HeroShowcase />
        <FreeAccessShowcase />
        <ResultsShowcase />
        <LiveToolSection />
        <PricingSection />
        <PartnersAndTestimonials />
        <FaqAccordion />
      </div>
    </PublicLayout>
  );
}

