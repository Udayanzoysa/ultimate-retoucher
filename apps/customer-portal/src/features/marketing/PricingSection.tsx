"use client";

import { api } from "@founders/api-client";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Empty, ErrorNotice } from "@/components/customer-ui";
import { productsKey, type Product } from "@/features/buy/buy-data";
import styles from "./homepage.module.css";
import { priceList, type PriceItem } from "./price-list";
import { newPublicClient } from "./public-client";

const PLAN_THEMES = [styles.pricingThemeCyan, styles.pricingThemeIndigo, styles.pricingThemeEmerald];
const PLAN_NOTES = ["Credits stay until you use them", "Lets you buy extra credits later"];

function Watermark({ className }: { className: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- watermark logo
  return <img src="/brand/ur-retouch-256.png" alt="" aria-hidden="true" className={className} />;
}

function PlanCard({ plan, theme }: { plan: PriceItem; theme: string }) {
  return (
    <article className={`${styles.pricingCard} ${theme} ${plan.bestValue ? styles.pricingCardFeatured : ""}`.trim()}>
      <Watermark className={styles.pricingWatermark} />

      <div className={styles.pricingCardBody}>
        <div className={styles.pricingTopRow}>
          <h3 className={styles.pricingName}>{plan.name}</h3>
          <span className={plan.bestValue ? styles.badgeFeatured : styles.badgeDark}>
            {plan.bestValue ? `Best value · ${plan.credits}` : plan.credits}
          </span>
        </div>

        <div className={styles.pricingValueGroup}>
          <span className={styles.pricingPrice}>{plan.price}</span>
          <span className={styles.pricingUnit}>{plan.perCredit}</span>
        </div>

        <ul className={styles.pricingFeatures}>
          {PLAN_NOTES.map((note) => (
            <li key={note}>
              <CheckCircle2 size={18} aria-hidden="true" />
              <span>{note}</span>
            </li>
          ))}
        </ul>
      </div>

      <Link href="/buy" className={plan.bestValue ? styles.pricingBtnPrimary : styles.pricingBtnSecondary}>
        <span>Buy {plan.name}</span>
        {plan.bestValue && <ArrowRight size={18} aria-hidden="true" />}
      </Link>
    </article>
  );
}

function ExtraCard({ extra }: { extra: PriceItem }) {
  return (
    <article className={`${styles.pricingCard} ${styles.pricingThemeViolet}`}>
      <Watermark className={styles.pricingWatermarkSm} />

      <div className={styles.pricingCardBody}>
        <div className={styles.pricingTopRow}>
          <h3 className={styles.pricingName}>{extra.name}</h3>
          <span className={styles.badgeDark}>{extra.credits}</span>
        </div>

        <div className={styles.extraPriceRow}>
          <span className={styles.pricingSubPrice}>{extra.price}</span>
          <span className={styles.pricingSubUnit}>{extra.perCredit}</span>
        </div>

        <p className={styles.pricingDesc}>For when your plan’s credits run low. You need a plan too.</p>
      </div>

      <Link href="/buy" className={`${styles.pricingBtnSecondary} ${styles.pricingBtnInline}`}>
        Buy {extra.name}
      </Link>
    </article>
  );
}

function Prices() {
  // The same list as the shop (/buy). The words are made here, so an answer that cannot be read shows as an error.
  const prices = useQuery({
    queryKey: [...productsKey, "homepage"],
    queryFn: async ({ signal }) => priceList(await api<Product[]>("/products/", { signal })),
  });
  const plans = prices.data?.plans ?? [];
  const extras = prices.data?.extras ?? [];

  return (
    <>
      {prices.isError && !prices.data && <ErrorNotice error={prices.error} onRetry={prices.refetch} />}
      {prices.isSuccess && plans.length + extras.length === 0 && <Empty title="Buying isn’t open yet." detail="Please check again soon." />}
      {prices.isPending && (
        <div className={styles.packagesGrid}>
          {PLAN_THEMES.map((theme, index) => (
            <div key={theme} className={`${styles.pricingCard} ${styles.pricingCardWaiting} ${theme}`}>
              {index === 0 && <p role="status" className={styles.pricingDesc}>Loading prices…</p>}
            </div>
          ))}
        </div>
      )}
      {plans.length > 0 && (
        <div className={styles.packagesGrid}>
          {plans.map((plan, index) => <PlanCard key={plan.code} plan={plan} theme={PLAN_THEMES[index % PLAN_THEMES.length]} />)}
        </div>
      )}
      <div className={styles.secondaryPlansGrid}>
        {prices.isPending && <div aria-hidden="true" className={`${styles.pricingCard} ${styles.pricingCardWaitingSm} ${styles.pricingThemeViolet}`} />}
        {extras.map((extra) => <ExtraCard key={extra.code} extra={extra} />)}
        <article className={`${styles.pricingCard} ${styles.pricingThemeSlateBlue}`}>
          <Watermark className={styles.pricingWatermarkSm} />
          <div className={styles.pricingCardBody}>
            <h3 className={styles.pricingName}>How credits work</h3>
            <p className={styles.pricingDesc}>
              You buy a plan once, with its credits. They stay in your balance until you use them.
            </p>
            <p className={styles.pricingDesc}>
              You see the price before an edit starts. If an edit fails, its credits go back to your balance.
            </p>
          </div>
        </article>
      </div>
    </>
  );
}

export function PricingSection() {
  const [queryClient] = useState(newPublicClient);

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
            <p className={styles.sectionSublead}>Plans with credits, and extra credits when you need more.</p>
          </div>
          <span className={styles.walletChip}>All prices in LKR</span>
        </div>

        <QueryClientProvider client={queryClient}><Prices /></QueryClientProvider>
      </div>
    </section>
  );
}
