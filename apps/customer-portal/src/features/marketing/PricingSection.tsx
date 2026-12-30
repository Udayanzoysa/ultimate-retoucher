"use client";

import { ArrowRight, CheckCircle2, Repeat, Wallet } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  CUSTOM_CREDIT_PRESETS,
  calculateCustomPack,
  creditPackages,
} from "./catalog-data";
import styles from "./homepage.module.css";

const THEME_CLASS = {
  cyan: styles.pricingThemeCyan,
  indigo: styles.pricingThemeIndigo,
  emerald: styles.pricingThemeEmerald,
} as const;

export function PricingSection() {
  const [selectedCredits, setSelectedCredits] = useState<number>(1000);
  const custom = calculateCustomPack(selectedCredits);

  return (
    <section
      id="pricing"
      aria-label="Pricing and credit packages"
      className={`${styles.sectionBlock} ${styles.sectionBorderTop}`.trim()}
    >
      <div className={`${styles.sectionContainer} ${styles.pricingStack}`.trim()}>
        <div className={styles.pricingHead}>
          <div>
            <h2 className={styles.displaySectionHeading}>Pricing &amp; Credit Packages</h2>
            <p className={styles.sectionSublead}>
              Permanent credit packs or monthly studio credits — all in LKR.
            </p>
          </div>
          <span className={styles.walletChip}>All prices in LKR · Two-balance wallet</span>
        </div>

        <div className={styles.packagesGrid}>
          {creditPackages.map((pkg) => (
            <article
              key={pkg.id}
              className={`${styles.pricingCard} ${THEME_CLASS[pkg.theme]} ${pkg.featured ? styles.pricingCardFeatured : ""}`.trim()}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- watermark logo */}
              <img
                src="/brand/ur-retouch-256.png"
                alt=""
                aria-hidden="true"
                className={styles.pricingWatermark}
              />

              <div className={styles.pricingCardBody}>
                <div className={styles.pricingTopRow}>
                  <h3 className={styles.pricingName}>{pkg.name}</h3>
                  <span className={pkg.featured ? styles.badgeFeatured : styles.badgeDark}>
                    {pkg.badge}
                  </span>
                </div>

                <div className={styles.pricingValueGroup}>
                  <span className={styles.pricingPrice}>{pkg.price}</span>
                  <span className={styles.pricingUnit}>{pkg.unitNote}</span>
                </div>

                <ul className={styles.pricingFeatures}>
                  {pkg.features.map((feat) => (
                    <li key={feat}>
                      <CheckCircle2 size={18} aria-hidden="true" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Link
                href={pkg.ctaHref}
                className={pkg.featured ? styles.pricingBtnPrimary : styles.pricingBtnSecondary}
              >
                <span>{pkg.ctaLabel}</span>
                {pkg.featured && <ArrowRight size={18} aria-hidden="true" />}
              </Link>
            </article>
          ))}
        </div>

        <div className={styles.secondaryPlansGrid}>
          <article className={`${styles.pricingCard} ${styles.pricingThemeViolet}`.trim()}>
            {/* eslint-disable-next-line @next/next/no-img-element -- watermark logo */}
            <img
              src="/brand/ur-retouch-256.png"
              alt=""
              aria-hidden="true"
              className={styles.pricingWatermarkSm}
            />

            <div className={styles.pricingCardBody}>
              <div className={styles.pricingTopRow}>
                <h3 className={styles.pricingName}>Monthly Subscription</h3>
                <span className={styles.badgeDark}>100 / month</span>
              </div>

              <div className={styles.monthlyPriceRow}>
                <span className={styles.pricingSubPrice}>LKR 3,500</span>
                <span className={styles.pricingSubUnit}>/ month · No rollover</span>
              </div>

              <p className={styles.pricingDesc}>
                100 monthly credits added at each billing cycle. Expires at month-end.
              </p>
            </div>

            <Link href="/credits" className={`${styles.pricingBtnSecondary} ${styles.pricingBtnInline}`.trim()}>
              Subscribe Monthly
            </Link>
          </article>

          <article className={`${styles.pricingCard} ${styles.pricingThemeSlateBlue}`.trim()}>
            {/* eslint-disable-next-line @next/next/no-img-element -- watermark logo */}
            <img
              src="/brand/ur-retouch-256.png"
              alt=""
              aria-hidden="true"
              className={styles.pricingWatermarkSm}
            />

            <div className={styles.pricingCardBody}>
              <div className={styles.pricingTopRow}>
                <h3 className={styles.pricingName}>Custom Credit Pack</h3>
                <span className={styles.badgeDarkAccent}>
                  {custom.tierLabel} · LKR {custom.rateLkr} / credit
                </span>
              </div>

              <div className={styles.customPackRow}>
                <div className={styles.monthlyPriceRow}>
                  <span className={styles.pricingSubPrice}>
                    LKR {custom.totalLkr.toLocaleString("en-US")}
                  </span>
                  <span className={styles.pricingSubUnit}>
                    for {custom.credits.toLocaleString("en-US")} credits
                  </span>
                </div>

                <div className={styles.customPresetBtns} role="group" aria-label="Credit pack sizes">
                  {CUSTOM_CREDIT_PRESETS.map((amount) => {
                    const active = custom.credits === amount;
                    return (
                      <button
                        key={amount}
                        type="button"
                        aria-pressed={active}
                        className={active ? styles.customPresetBtnActive : styles.customPresetBtn}
                        onClick={() => setSelectedCredits(amount)}
                      >
                        {amount === 850 ? "850+" : amount.toLocaleString("en-US")}
                      </button>
                    );
                  })}
                </div>
              </div>

              <p className={styles.pricingDesc}>
                Lite (10+ @ LKR 35) or Pro (850+ @ LKR 26). Permanent balance — never expires.
              </p>
            </div>

            <Link href="/credits" className={`${styles.pricingBtnSecondary} ${styles.pricingBtnInline}`.trim()}>
              Buy Custom Pack
            </Link>
          </article>
        </div>

        <div className={styles.walletCard}>
          {/* eslint-disable-next-line @next/next/no-img-element -- watermark logo */}
          <img
            src="/brand/ur-retouch-256.png"
            alt=""
            aria-hidden="true"
            className={styles.walletWatermark}
          />
          <div className={styles.walletHead}>
            <h3 className={styles.pricingName}>Credit Wallet &amp; Billing</h3>
            <span className={styles.walletRuleNote}>Expiring monthly credits are used first</span>
          </div>

          <div className={styles.walletGrid}>
            <div className={styles.walletCol}>
              <div className={styles.walletColHead}>
                <Wallet size={20} aria-hidden="true" />
                <h4>Purchased Credits (Permanent)</h4>
              </div>
              <p>
                Starter, Pro, Business &amp; Custom packs · Never expires · Active subscription required to run jobs.
              </p>
            </div>

            <div className={styles.walletCol}>
              <div className={styles.walletColHead}>
                <Repeat size={20} aria-hidden="true" />
                <h4>Monthly Credits (Cycle Balance)</h4>
              </div>
              <p>
                100 credits / billing month · Expires at month-end · Consumed first; failed jobs release reserved credits.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
