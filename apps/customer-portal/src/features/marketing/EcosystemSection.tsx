"use client";

import { ArrowRight, CheckCircle2, Cloud, Download, Laptop } from "lucide-react";
import Link from "next/link";
import { ecosystemCards } from "./catalog-data";
import styles from "./homepage.module.css";
import { useReveal } from "./useReveal";

export function EcosystemSection() {
  const { ref, visible } = useReveal<HTMLElement>();

  return (
    <section
      ref={ref}
      id="desktop-and-cloud"
      className={`${styles.bandMuted} ${styles.reveal} ${visible ? "" : styles.revealHidden}`.trim()}
      aria-labelledby="ecosystem-heading"
    >
      <div className={styles.frame}>
        <div className={styles.sectionHead}>
          <div>
            <span className={styles.monoKicker}>Offline Desktop &amp; Browser Cloud</span>
            <h2 id="ecosystem-heading" className={styles.sectionTitle}>
              Two studio workflows under one account
            </h2>
            <p className={styles.sectionLead}>
              Keep client portraits completely offline in the Windows Portrait Volume app, or open Browser Studio from
              any device to adjust, compare, and download results.
            </p>
          </div>
        </div>

        <div className={styles.ecosystemGrid}>
          {ecosystemCards.map((card) => {
            const isDesktop = card.id === "desktop";
            const Icon = isDesktop ? Laptop : Cloud;
            return (
              <article key={card.id} className={styles.ecosystemCard}>
                <span className={styles.monoKicker}>
                  <Icon size={14} aria-hidden="true" style={{ display: "inline", marginRight: 6 }} />
                  {card.kicker}
                </span>
                <h3>{card.title}</h3>
                <p>{card.summary}</p>
                <ul className={styles.ecosystemBullets}>
                  {card.bullets.map((line) => (
                    <li key={line}>
                      <CheckCircle2 size={15} aria-hidden="true" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
                <Link href={card.ctaHref} className={isDesktop ? styles.secondaryBtn : styles.primaryBtn}>
                  {isDesktop && <Download size={16} aria-hidden="true" />}
                  {card.ctaLabel}
                  {!isDesktop && <ArrowRight size={16} aria-hidden="true" />}
                </Link>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
