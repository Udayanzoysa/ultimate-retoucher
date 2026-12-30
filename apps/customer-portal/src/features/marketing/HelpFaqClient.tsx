"use client";

import { ChevronDown, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AuthTrigger } from "@/components/auth-modal";
import { helpGuides } from "./subpages-data";
import styles from "./subpages.module.css";

export interface HelpFaqItem {
  id: string;
  number: string;
  question: string;
  answer: string;
  defaultOpen?: boolean;
}

export function HelpFaqClient({ items }: { items: readonly HelpFaqItem[] }) {
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLowerCase();

  const filtered = normalized
    ? items.filter(
        (item) =>
          item.question.toLowerCase().includes(normalized) ||
          item.answer.toLowerCase().includes(normalized),
      )
    : items;

  return (
    <div className={styles.subpageSurface}>
      {/* Editorial Hero + Search */}
      <section aria-label="Help center" className={styles.heroBordered}>
        <div className={`${styles.frame} ${styles.heroHeaderFlex}`}>
          <div className={styles.heroNarrow}>
            <span className={styles.monoKicker}>Documentation &amp; Answers</span>
            <h1 className={styles.heroDisplay}>
              Help
              <br />
              <em>for your studio.</em>
            </h1>
            <p className={styles.heroLead}>Answers about uploads, credits and editing results.</p>
          </div>

          <div className={styles.searchBoxWrap}>
            <label htmlFor="helpSearch" className={styles.monoKicker}>
              Search topics
            </label>
            <div className={styles.searchRelative}>
              <Search size={16} className={styles.searchIcon} aria-hidden="true" />
              <input
                id="helpSearch"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search uploads, credits, history…"
                className={styles.searchInput}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 2-Column Sticky Summary + FAQ */}
      <section id="faq" aria-label="Frequently asked questions" className={styles.sectionPad}>
        <div className={`${styles.frame} ${styles.faqSplitGrid}`}>
          <aside className={styles.glanceCard} aria-label="Studio rules and limits">
            <span className={styles.monoKickerAccent}>At a Glance</span>
            <h2 className={styles.cardTitle}>Studio rules &amp; limits</h2>
            <p className={styles.cardSub}>Key technical limits and billing protections built into Ultimate Retoucher.</p>
            <dl className={styles.glanceDl}>
              <div className={styles.glanceRow}>
                <dt>Supported formats</dt>
                <dd>JPEG, PNG, WebP</dd>
              </div>
              <div className={styles.glanceRow}>
                <dt>Browser Studio max</dt>
                <dd>64 MB · 64 MP</dd>
              </div>
              <div className={styles.glanceRow}>
                <dt>Desktop App max</dt>
                <dd>24 MP (Local)</dd>
              </div>
              <div className={styles.glanceRow}>
                <dt>Failed jobs</dt>
                <dd className={styles.glanceDdAccent}>Credits released</dd>
              </div>
            </dl>
          </aside>

          <div className={styles.faqList}>
            {filtered.length > 0 ? (
              filtered.map((item) => (
                <details key={item.id} className={styles.faqItem} open={Boolean(normalized) || item.defaultOpen}>
                  <summary>
                    <span className={styles.faqSummaryLeft}>
                      <span className={styles.faqNum}>{item.number}</span>
                      <span className={styles.faqQuestion}>{item.question}</span>
                    </span>
                    <ChevronDown size={16} className={styles.faqChevron} aria-hidden="true" />
                  </summary>
                  <div className={styles.faqAnswer}>{item.answer}</div>
                </details>
              ))
            ) : (
              <div className={styles.cardBox}>
                <h2 className={styles.cardTitle}>No matching help topics</h2>
                <p className={styles.cardSub}>Try searching for uploads, credits, card, bank slip, or history.</p>
                <div>
                  <button type="button" className={styles.btnSecondary} onClick={() => setQuery("")}>
                    Show all questions
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Raised Guides Band */}
      <section id="guides" aria-label="Related guides" className={styles.bandRaised}>
        <div className={`${styles.frame} ${styles.guidesGrid}`}>
          {helpGuides.map((guide) => (
            <Link key={guide.id} href={guide.href} className={styles.guideCard}>
              <div>
                <span className={styles.monoKickerAccent}>{guide.kicker}</span>
                <h3 className={styles.guideTitle}>{guide.title}</h3>
                <p className={styles.guideDesc}>{guide.description}</p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Closing Dark CTA Banner */}
      <section id="cta-banner" aria-label="Sign in or contact support" className={styles.ctaBannerSection}>
        <div className={styles.frame}>
          <div className={styles.ctaBannerDark}>
            <div className={styles.ctaCopyMax}>
              <span className={styles.darkKickerAccent}>Browser Studio</span>
              <h2 className={styles.darkHeading}>Check your credits or edit history.</h2>
              <p className={styles.ctaBannerLeadDark}>
                Sign in to view your active wallet balance, download previous outputs, or start a new portrait session.
              </p>
            </div>
            <div className={styles.heroActionsClean}>
              <AuthTrigger mode="signin" className={styles.btnBannerPrimary}>
                Sign in
              </AuthTrigger>
              <Link href="/support" className={styles.btnBannerSecondary}>
                Contact Support
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
