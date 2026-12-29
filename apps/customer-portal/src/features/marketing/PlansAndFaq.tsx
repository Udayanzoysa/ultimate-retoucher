"use client";

import { ArrowRight, Download } from "lucide-react";
import Link from "next/link";
import { homepageFaqs, planHighlights } from "./catalog-data";
import styles from "./homepage.module.css";
import { useReveal } from "./useReveal";

export function PlansAndFaq() {
  const { ref, visible } = useReveal<HTMLElement>();

  return (
    <section
      ref={ref}
      id="plans"
      className={`${styles.section} ${styles.reveal} ${visible ? "" : styles.revealHidden}`.trim()}
      aria-labelledby="plans-heading"
    >
      <div className={styles.frame}>
        <div className={styles.sectionHead}>
          <div>
            <span className={styles.monoKicker}>Tokens, plans &amp; answers</span>
            <h2 id="plans-heading" className={styles.sectionTitle}>
              Clear token accounting with zero surprise charges
            </h2>
            <p className={styles.sectionLead}>
              Sign in to review active Lite, Pro, and Heavy plan rates inside Usage &amp; Plans, or download Portrait
              Volume for Windows directly.
            </p>
          </div>
          <Link href="/credits" className={styles.secondaryBtn}>
            Usage &amp; Plans <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>

        <div className={styles.plansGrid}>
          {planHighlights.map((item) => (
            <article key={item.name} className={styles.planCard}>
              <span className={styles.planNote}>{item.note}</span>
              <h3>{item.name}</h3>
              <p>{item.detail}</p>
            </article>
          ))}
        </div>

        <div className={styles.faqLayout}>
          <div>
            <span className={styles.monoKicker}>Common questions</span>
            <h2 className={styles.sectionTitle}>Privacy, formats, and token rules</h2>
            <p className={styles.sectionLead}>
              More upload and billing details live in the Help center at any time.
            </p>
            <div className={styles.heroActions} style={{ marginTop: 18 }}>
              <Link href="/help" className={styles.secondaryBtn}>
                Open Help <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className={styles.faqList}>
            {homepageFaqs.map((faq, index) => (
              <details key={faq.q} open={index === 0}>
                <summary>{faq.q}</summary>
                <p>{faq.a}</p>
              </details>
            ))}
          </div>
        </div>

        <div className={styles.ctaBanner}>
          <div>
            <span className={styles.darkKicker}>Start retouching</span>
            <h3>Open Browser Studio or run offline on Windows</h3>
            <p>
              Create your account to test live light and color tools, compare edits side by side, and manage downloads
              from one studio.
            </p>
          </div>
          <div className={styles.darkActions}>
            <Link href="/register" className={styles.darkPrimaryBtn}>
              Get started <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link href="/portrait-volume" className={styles.darkSecondaryBtn}>
              <Download size={16} aria-hidden="true" /> Desktop App
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
