import { ArrowRight, CheckCircle2, Download } from "lucide-react";
import Link from "next/link";
import { AuthTrigger } from "@/components/auth-modal";
import { heroContent } from "./catalog-data";
import styles from "./homepage.module.css";

export function HeroShowcase() {
  return (
    <section aria-label="Hero banner" className={styles.heroBanner}>
      {/* eslint-disable-next-line @next/next/no-img-element -- full-bleed static hero portrait */}
      <img
        src={heroContent.heroImage.src}
        alt={heroContent.heroImage.alt}
        className={styles.heroBgImg}
      />

      <div className={styles.heroScrim} aria-hidden="true" />

      <div className={styles.heroContent}>
        <div className={styles.heroCopy}>
          <h1 className={styles.heroHeading}>{heroContent.headline}</h1>
          <p className={styles.heroSubcopy}>{heroContent.lead}</p>

          <div className={styles.heroCtas}>
            <AuthTrigger mode={heroContent.primaryCta.authMode} className={styles.heroPrimaryPill}>
              <span>{heroContent.primaryCta.label}</span>
              <ArrowRight size={18} aria-hidden="true" />
            </AuthTrigger>
            <Link href={heroContent.secondaryCta.href} className={styles.heroSecondaryPill}>
              <Download size={18} aria-hidden="true" />
              <span>{heroContent.secondaryCta.label}</span>
            </Link>
          </div>

          <ul className={styles.heroCapabilities}>
            {heroContent.capabilities.map((label) => (
              <li key={label}>
                <CheckCircle2 size={16} aria-hidden="true" />
                <span>{label}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
