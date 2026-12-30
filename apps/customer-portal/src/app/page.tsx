import type { Metadata } from "next";
import { PublicLayout } from "@/components/public-layout";
import { EcosystemSection } from "@/features/marketing/EcosystemSection";
import { HeroShowcase } from "@/features/marketing/HeroShowcase";
import { PlansAndFaq } from "@/features/marketing/PlansAndFaq";
import { RecipePlayground } from "@/features/marketing/RecipePlayground";
import { ToolShowcase } from "@/features/marketing/ToolShowcase";
import "@/features/marketing/display-font.css";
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
        <RecipePlayground />
        <ToolShowcase />
        <EcosystemSection />
        <PlansAndFaq />
      </div>
    </PublicLayout>
  );
}

