import { ArrowRight, Download } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { heroData } from "./catalog-data";
import styles from "./homepage.module.css";

export function HeroShowcase() {
  return (
    <section className={styles.heroSection} aria-labelledby="hero-title">
      <div className={styles.frame}>
        <div className={styles.heroGrid}>
          <div className={styles.heroCopy}>
            <span className={styles.monoKicker}>{heroData.kicker}</span>
            <h1 id="hero-title" className={styles.heroTitle}>
              {heroData.headlineTop}
              <span className={styles.heroTitleAccent}>{heroData.headlineAccent}</span>
            </h1>
            <p className={styles.heroLead}>{heroData.lead}</p>

            <div className={styles.heroActions}>
              <Link href={heroData.primaryCta.href} className={styles.primaryBtn}>
                {heroData.primaryCta.label} <ArrowRight size={17} aria-hidden="true" />
              </Link>
              <Link href={heroData.secondaryCta.href} className={styles.secondaryBtn}>
                <Download size={16} aria-hidden="true" /> {heroData.secondaryCta.label}
              </Link>
              <Link href="/login" className={styles.heroSignIn}>
                Sign in
              </Link>
            </div>

            <div className={styles.metaRow} aria-label="Studio details">
              {heroData.metaChips.map((chip) => (
                <span key={chip}>{chip}</span>
              ))}
            </div>
          </div>

          <div className={styles.heroMedia}>
            <figure className={styles.heroPortraitFrame}>
              <div className={styles.heroPortraitMatte}>
                <Image
                  src={heroData.heroImage.src}
                  alt={heroData.heroImage.alt}
                  fill
                  priority
                  sizes="(max-width: 1040px) 92vw, 480px"
                  className={styles.heroPortraitImg}
                />
              </div>
              <figcaption className={styles.heroPortraitCap}>
                <span>Studio editorial sample · untouched source &amp; real retouch output below</span>
                <code>1050 × 1312 PX</code>
              </figcaption>
            </figure>
          </div>
        </div>
      </div>
    </section>
  );
}
