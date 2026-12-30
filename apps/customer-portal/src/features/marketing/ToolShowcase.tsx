"use client";

import { ArrowUpRight, Eye } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { homepageTools, verifiedPair } from "./catalog-data";
import styles from "./homepage.module.css";
import { useReveal } from "./useReveal";

export function ToolShowcase() {
  const { ref, visible } = useReveal<HTMLElement>();
  const [activeId, setActiveId] = useState<string>(homepageTools[0].id);
  const [touchOpenId, setTouchOpenId] = useState<string | null>(null);
  const [touchSide, setTouchSide] = useState<"result" | "original">("result");

  const activeTool = homepageTools.find((tool) => tool.id === activeId) ?? homepageTools[0];

  function toggleTouchPreview(id: string) {
    setTouchOpenId((prev) => (prev === id ? null : id));
    setActiveId(id);
    setTouchSide("result");
  }

  return (
    <section
      ref={ref}
      id="tools"
      className={`${styles.section} ${styles.reveal} ${visible ? "" : styles.revealHidden}`.trim()}
      aria-labelledby="tools-heading"
    >
      <div className={styles.frame}>
        <div className={styles.sectionHead}>
          <div>
            <span className={styles.monoKicker}>Retouching workflows</span>
            <h2 id="tools-heading" className={styles.sectionTitle}>
              Focused tools built around real portrait work
            </h2>
            <p className={styles.sectionLead}>
              Hover or focus any row on desktop—or tap Preview on touch screens—to see its outcome, supported studio
              surface, and sample status.
            </p>
          </div>
          <Link href="/tools" className={styles.secondaryBtn}>
            View Tools page <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </div>

        <div className={styles.toolRowsWrap}>
          <ul className={styles.toolList}>
            {homepageTools.map((tool) => {
              const isActive = tool.id === activeTool.id;
              const isTouchExpanded = touchOpenId === tool.id;
              return (
                <li
                  key={tool.id}
                  className={`${styles.toolRow} ${isActive ? styles.toolRowActive : ""}`.trim()}
                  onMouseEnter={() => setActiveId(tool.id)}
                  onFocus={() => setActiveId(tool.id)}
                >
                  <div className={styles.toolRowMain}>
                    <span className={styles.toolIdx}>{tool.index}</span>
                    <div className={styles.toolInfo}>
                      <h3>{tool.name}</h3>
                      <p>
                        {tool.summary} {tool.outcome}
                      </p>
                      <div className={styles.toolBadges}>
                        {tool.surfaces.map((surface) => (
                          <span key={surface} className={styles.surfaceBadge}>
                            {surface}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className={styles.toolActions}>
                      <button
                        type="button"
                        className={styles.previewToggleBtn}
                        aria-expanded={isTouchExpanded}
                        aria-controls={`tool-preview-${tool.id}`}
                        onClick={() => toggleTouchPreview(tool.id)}
                      >
                        <Eye size={14} aria-hidden="true" />
                        {isTouchExpanded ? "Hide sample" : "Preview"}
                      </button>
                      <Link href={tool.ctaHref} className={styles.toolRowLink}>
                        {tool.ctaLabel} <ArrowUpRight size={14} aria-hidden="true" />
                      </Link>
                    </div>
                  </div>

                  {isTouchExpanded && (
                    <div id={`tool-preview-${tool.id}`} className={styles.touchPreviewBox} role="region" aria-live="polite">
                      {tool.hasVerifiedSample ? (
                        <>
                          <div className={styles.previewMatte}>
                            <Image
                              src={touchSide === "result" ? verifiedPair.result : verifiedPair.original}
                              alt={`${tool.name}, ${touchSide === "result" ? "Result" : "Original"}`}
                              fill
                              sizes="(max-width: 768px) 92vw, 320px"
                              className={styles.previewImg}
                            />
                          </div>
                          <div className={styles.heroActions}>
                            <button
                              type="button"
                              className={styles.previewToggleBtn}
                              aria-pressed={touchSide === "result"}
                              onClick={() => setTouchSide((s) => (s === "result" ? "original" : "result"))}
                            >
                              Showing {touchSide === "result" ? "Result" : "Original"} · Tap to switch
                            </button>
                          </div>
                        </>
                      ) : null}
                      <p className={styles.heroPortraitCap}>{tool.previewNote}</p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <aside className={styles.desktopPreviewCard} aria-label="Selected tool preview">
            <div className={styles.previewMatte}>
              <Image
                src={activeTool.hasVerifiedSample ? verifiedPair.result : verifiedPair.original}
                alt={`${activeTool.name} preview sample`}
                fill
                sizes="320px"
                className={styles.previewImg}
              />
            </div>
            <div className={styles.previewMeta}>
              <span className={styles.monoKicker}>
                {activeTool.index} · {activeTool.hasVerifiedSample ? "VERIFIED OUTPUT" : "STUDIO WORKFLOW"}
              </span>
              <strong>{activeTool.name}</strong>
              <p>{activeTool.previewNote}</p>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
