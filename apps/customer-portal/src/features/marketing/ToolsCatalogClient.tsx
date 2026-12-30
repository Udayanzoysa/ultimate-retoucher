"use client";

import { ArrowRight, Contrast, Palette, ScanFace, Shirt, Sparkles, SwatchBook, Target } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AuthTrigger } from "@/components/auth-modal";
import { toolsCatalog, type ToolCatalogEntry, type ToolFilterTag } from "./subpages-data";
import styles from "./subpages.module.css";

const TOOL_ICON: Record<ToolCatalogEntry["icon"], typeof Palette> = {
  palette: Palette,
  swatch: SwatchBook,
  skin: ScanFace,
  blemish: Target,
  fabric: Shirt,
  contrast: Contrast,
  sparkles: Sparkles,
};

const FILTER_TABS: { id: ToolFilterTag; label: string }[] = [
  { id: "all", label: "All tools (7)" },
  { id: "standard", label: "Standard" },
  { id: "premium", label: "Premium" },
  { id: "desktop", label: "Desktop App" },
];

export function ToolsCatalogClient() {
  const [filter, setFilter] = useState<ToolFilterTag>("all");

  const visibleTools = toolsCatalog.filter((tool) => filter === "all" || tool.tags.includes(filter));

  return (
    <div className={styles.subpageSurface}>
      {/* Hero */}
      <section aria-label="Tools overview" className={styles.heroBordered}>
        <div className={`${styles.frame} ${styles.heroHeaderFlex}`}>
          <div className={styles.heroNarrow}>
            <span className={styles.monoKicker}>Browser Studio &amp; Desktop · 7 Engines</span>
            <h1 className={styles.heroDisplay}>
              Tools built for
              <br />
              <em>natural retouching.</em>
            </h1>
            <p className={styles.heroLead}>
              Studio shows how each tool processes your photo. Find editing rates in Credits after signing in.
            </p>
          </div>

          <div className={styles.heroActionsClean}>
            <AuthTrigger mode="register" className={styles.btnPrimary}>
              <span>Open your studio</span>
              <ArrowRight size={16} aria-hidden="true" />
            </AuthTrigger>
            <a href="#processing-modes" className={styles.btnSecondary}>
              <span>Processing modes</span>
            </a>
          </div>
        </div>
      </section>

      {/* Tools Directory Grid */}
      <section id="tools-grid" aria-label="Retouching tools directory" className={styles.sectionPad}>
        <div className={styles.frame}>
          <div className={styles.filterBar}>
            <div className={styles.filterGroup} role="tablist" aria-label="Filter tools by mode">
              {FILTER_TABS.map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`${styles.filterPill} ${active ? styles.filterPillActive : ""}`.trim()}
                    onClick={() => setFilter(tab.id)}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <span className={styles.specLine}>Rates shown before you confirm</span>
          </div>

          <div className={styles.toolsGrid}>
            {visibleTools.map((tool) => {
              const Icon = TOOL_ICON[tool.icon];
              if (tool.wide) {
                return (
                  <article key={tool.id} className={`${styles.toolCard} ${styles.toolCardWide}`.trim()}>
                    <div className={styles.wideInner}>
                      <div className={styles.wideCopy}>
                        <div className={styles.wideMetaRow}>
                          <span className={styles.rowNum}>{tool.number}</span>
                          {tool.kicker && <span className={styles.specLine}>{tool.kicker}</span>}
                        </div>
                        <h2 className={styles.toolTitle}>{tool.name}</h2>
                        <p className={styles.toolDesc}>{tool.description}</p>
                      </div>
                      <div className={styles.pillGroup}>
                        {tool.pills.map((pill) => (
                          <span key={pill} className={styles.surfacePill}>
                            {pill}
                          </span>
                        ))}
                      </div>
                    </div>
                  </article>
                );
              }

              return (
                <article key={tool.id} className={styles.toolCard}>
                  <div>
                    <div className={styles.toolCardTop}>
                      <span className={styles.rowNum}>{tool.number}</span>
                      <span className={styles.toolIconBox}>
                        <Icon size={18} aria-hidden="true" />
                      </span>
                    </div>
                    <h2 className={styles.toolTitle}>{tool.name}</h2>
                    <p className={styles.toolDesc}>{tool.description}</p>
                  </div>
                  <div className={styles.toolFooter}>
                    {tool.pills.map((pill) => (
                      <span key={pill} className={styles.surfacePill}>
                        {pill}
                      </span>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* Fixed Dark Processing Transparency Band */}
      <section id="processing-modes" aria-label="Transparent processing modes" className={styles.bandDark}>
        <div className={styles.frame}>
          <div className={styles.workflowHead}>
            <span className={styles.darkKickerAccent}>Transparent Processing</span>
            <h2 className={styles.darkHeading}>You always see where your photo runs and what it costs.</h2>
            <p className={styles.darkSubcopy}>
              Before you confirm any edit in Browser Studio, the workspace shows the exact credit rate and processing
              path.
            </p>
          </div>

          <div className={styles.modesGrid}>
            <div className={styles.modeCard}>
              <span className={styles.modeBadgeGreen}>Desktop App</span>
              <h3 className={styles.modeTitle}>Local Offline (Win &amp; Mac)</h3>
              <p className={styles.modeDesc}>
                Runs directly on your Windows x64 or macOS computer. Your photographs stay on your disk and export as
                full-resolution PNGs.
              </p>
            </div>

            <div className={styles.modeCard}>
              <span className={styles.modeBadgeMuted}>Standard</span>
              <h3 className={styles.modeTitle}>Our Own Servers</h3>
              <p className={styles.modeDesc}>
                Standard processing runs on Ultimate Retoucher servers. Credits are reserved while a job runs and
                released if a job fails.
              </p>
            </div>

            <div className={styles.modeCard}>
              <span className={styles.modeBadgeAccent}>Premium · Pro Plan</span>
              <h3 className={styles.modeTitle}>Opt-In Cloud Processor</h3>
              <p className={styles.modeDesc}>
                Opt-in Premium processing runs on a third-party cloud processor only after you confirm the credit cost
                in Studio.{" "}
                <Link href="/help#faq" className={styles.inlineHelpLink}>
                  See disclosure in Help
                </Link>
                .
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Closing CTA Banner */}
      <section id="cta-banner" aria-label="Open studio or try desktop" className={styles.ctaBannerSection}>
        <div className={styles.frame}>
          <div className={styles.ctaBannerSurface}>
            <div className={styles.ctaCopyMax}>
              <span className={styles.monoKickerAccent}>Ready to retouch</span>
              <h2 className={styles.sectionDisplay}>Open your studio or try Desktop.</h2>
              <p className={styles.ctaBannerLeadSurface}>
                Sign in to view your credit balance, run any of the seven retouching workflows, and compare results side
                by side.
              </p>
            </div>
            <div className={styles.heroActionsClean}>
              <AuthTrigger mode="register" className={styles.btnPrimary}>
                Open your studio
              </AuthTrigger>
              <Link href="/ultimate-retoucher" className={styles.btnSecondary}>
                Ultimate Retoucher (Win &amp; Mac)
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
