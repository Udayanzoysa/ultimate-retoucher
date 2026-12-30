"use client";

import { ArrowDown, ChevronLeft, ChevronRight, Download as DownloadIcon, ZoomIn } from "lucide-react";
import { api } from "@founders/api-client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { clampSplit, stepSplit } from "@/components/before-after-state";
import {
  downloadsKey,
  primaryMacDownload,
  primaryWindowsDownload,
  safeDownloadHref,
  type Download,
} from "@/features/resources/release-words";
import {
  ultimateRetoucherWorkflowRows,
  ultimateRetoucherZones,
} from "./subpages-data";
import styles from "./subpages.module.css";

type InspectorMode = "original" | "split" | "result";

export function UltimateRetoucherView() {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <UltimateRetoucherContent />
    </QueryClientProvider>
  );
}

function UltimateRetoucherContent() {
  const downloads = useQuery({
    queryKey: downloadsKey,
    queryFn: ({ signal }) => api<Download[]>("/downloads/", { signal }),
    staleTime: 30_000,
  });
  const windowsInstaller = downloads.data ? primaryWindowsDownload(downloads.data) : null;
  const macInstaller = downloads.data ? primaryMacDownload(downloads.data) : null;
  const windowsDownloadHref = safeDownloadHref(windowsInstaller?.url);
  const displayVersion = windowsInstaller?.version ?? macInstaller?.version ?? null;
  const releaseChannelNote =
    windowsInstaller?.channel === "beta" ? `Version ${windowsInstaller.version} (Beta)` : displayVersion ? `Version ${displayVersion}` : "Latest Admin Release";
  const [split, setSplit] = useState(50);
  const [mode, setMode] = useState<InspectorMode>("split");
  const [zoomed, setZoomed] = useState(false);
  const [activeZoneId, setActiveZoneId] = useState(ultimateRetoucherZones[0].id);
  const [activeFilter, setActiveFilter] = useState(ultimateRetoucherZones[0].filter);
  const draggingRef = useRef(false);

  function updateFromPointer(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    setMode("split");
    setSplit(clampSplit(((event.clientX - rect.left) / rect.width) * 100));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setMode("split");
      setSplit((prev) => stepSplit(prev, -5));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setMode("split");
      setSplit((prev) => stepSplit(prev, 5));
    } else if (event.key === "Home") {
      event.preventDefault();
      setMode("split");
      setSplit(50);
    }
  }

  function selectZone(zoneId: string) {
    const zone = ultimateRetoucherZones.find((item) => item.id === zoneId);
    if (!zone) return;
    setActiveZoneId(zone.id);
    setActiveFilter(zone.filter);
    setMode("split");
    setSplit(zone.split);
  }

  function resetInspector() {
    setZoomed(false);
    setActiveZoneId(ultimateRetoucherZones[0].id);
    setActiveFilter(ultimateRetoucherZones[0].filter);
    setMode("split");
    setSplit(50);
  }

  const clipInset =
    mode === "original"
      ? "inset(0 0 0 100%)"
      : mode === "result"
        ? "inset(0 0 0 0%)"
        : `inset(0 0 0 ${split}%)`;

  const readoutText =
    mode === "original" ? "100% / 0%" : mode === "result" ? "0% / 100%" : `${split}% / ${100 - split}%`;

  return (
    <div className={styles.subpageSurface}>
      {/* Hero */}
      <section aria-label="Ultimate Retoucher Desktop & Mac" className={styles.heroSection}>
        <div className={`${styles.frame} ${styles.heroGrid}`}>
          <div className={styles.heroCopyCol}>
            <span className={styles.monoKicker}>
              Windows &amp; macOS Desktop Studio{displayVersion ? ` · Version ${displayVersion}` : ""}
            </span>
            <h1 className={styles.heroDisplay}>
              Ultimate Retoucher
              <br />
              <em>for Desktop &amp; Mac.</em>
            </h1>
            <p className={styles.heroLead}>
              Shape light around the eyes, cheeks and lips. Compare the result with your original, then export a
              full-resolution PNG. Your photos stay on your computer.
            </p>

            <div className={styles.heroActions}>
              {windowsDownloadHref ? (
                <a
                  id="download"
                  href={windowsDownloadHref}
                  download
                  aria-label={`Download Ultimate Retoucher ${windowsInstaller?.version ?? ""} for Windows`}
                  className={styles.btnPrimary}
                >
                  <DownloadIcon size={16} aria-hidden="true" />
                  <span>Download for Windows</span>
                </a>
              ) : (
                <Link id="download" href="/downloads" className={styles.btnPrimary}>
                  <DownloadIcon size={16} aria-hidden="true" />
                  <span>Download for Windows</span>
                </Link>
              )}
              <Link href="/downloads" className={styles.btnSecondary}>
                <DownloadIcon size={16} aria-hidden="true" />
                <span>Mac &amp; all installers</span>
              </Link>
              <a href="#results" className={styles.btnAnchorMuted}>
                <span>Inspect before &amp; after</span>
                <ArrowDown size={16} aria-hidden="true" />
              </a>
            </div>

            <div className={styles.specLine}>
              <span>{releaseChannelNote}</span>
              <span aria-hidden="true">·</span>
              <span>Windows x64 &amp; macOS Universal</span>
              <span aria-hidden="true">·</span>
              <span>JPEG, PNG and WebP up to 24 MP</span>
            </div>
          </div>

          <div className={styles.framedPortraitCard}>
            <div className={styles.portraitStageBox}>
              {/* eslint-disable-next-line @next/next/no-img-element -- static showcase portrait */}
              <img
                src="/landing/ultimate-retoucher-hero.jpg"
                alt="Studio portrait demonstrating natural dimensional lighting around the eyes, cheeks, and lips"
                className={styles.portraitStageImg}
              />
            </div>
            <div className={styles.framedMeta}>
              <span>Ultimate Retoucher · Local GPU</span>
              <span>Up to 24 MP · Full-Res PNG</span>
            </div>
          </div>
        </div>
      </section>

      {/* Fixed Dark Interactive Comparison Band */}
      <section id="results" aria-label="Interactive before and after comparison" className={styles.bandDark}>
        <div className={styles.frame}>
          <div className={styles.darkHeaderRow}>
            <div>
              <div className={styles.darkKickerRow}>
                <span className={styles.darkKicker}>Interactive Comparison</span>
                <span className={styles.realOutputBadge}>Real Output</span>
              </div>
              <h2 className={styles.darkHeading}>
                Sculpted volume without
                <br />
                <span className={styles.darkHeadingAccent}>over-retouched skin.</span>
              </h2>
            </div>
            <p className={styles.darkSubcopy}>
              Scrub across the portrait to inspect how Ultimate Retoucher restores midtone contour and facial depth
              while preserving natural skin grain.
            </p>
          </div>

          <div className={styles.playgroundGrid}>
            <div className={styles.baCardDark}>
              <div
                className={styles.baStage}
                onPointerDown={(event) => {
                  draggingRef.current = true;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  updateFromPointer(event);
                }}
                onPointerMove={(event) => {
                  if (draggingRef.current) updateFromPointer(event);
                }}
                onPointerUp={() => {
                  draggingRef.current = false;
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- base portrait layer */}
                <img
                  src="/landing/ultimate-retoucher-hero.jpg"
                  alt="Original portrait before light shaping"
                  className={`${styles.baImg} ${styles.baImgOriginal} ${zoomed ? styles.baImgZoomed : ""}`.trim()}
                />

                <div className={styles.baAfterLayer} style={{ clipPath: clipInset }}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- retouched portrait layer */}
                  <img
                    src="/landing/ultimate-retoucher-hero.jpg"
                    alt="Portrait after Ultimate Retoucher light shaping"
                    className={`${styles.baImg} ${zoomed ? styles.baImgZoomed : ""}`.trim()}
                    style={{ filter: activeFilter }}
                  />
                </div>

                <span className={styles.baLabelLeft} aria-hidden="true">
                  Original
                </span>
                <span className={styles.baLabelRight} aria-hidden="true">
                  Retouch Result
                </span>

                {mode === "split" && (
                  <div className={styles.baDivider} style={{ left: `${split}%` }}>
                    <button
                      type="button"
                      role="slider"
                      aria-label="Drag or use arrow keys to compare original and result"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={split}
                      aria-valuetext={`${split}% Original, ${100 - split}% Retouch Result`}
                      className={styles.baHandle}
                      onKeyDown={handleKeyDown}
                    >
                      <ChevronLeft size={16} aria-hidden="true" />
                      <ChevronRight size={16} className={styles.baHandleChevronRight} aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              <div className={styles.baControlsBar}>
                <div className={styles.baModeGroup} role="group" aria-label="Comparison view mode">
                  {(["original", "split", "result"] as const).map((entry) => {
                    const active = mode === entry;
                    const label = entry === "original" ? "Original" : entry === "split" ? "Split" : "Result";
                    return (
                      <button
                        key={entry}
                        type="button"
                        aria-pressed={active}
                        className={`${styles.baModeBtn} ${active ? styles.baModeBtnActive : ""}`.trim()}
                        onClick={() => {
                          if (entry === "split" && (split === 0 || split === 100)) setSplit(50);
                          setMode(entry);
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                <div className={styles.baRightTools}>
                  <button
                    type="button"
                    aria-pressed={zoomed}
                    className={`${styles.baZoomBtn} ${zoomed ? styles.baZoomBtnActive : ""}`.trim()}
                    onClick={() => setZoomed((prev) => !prev)}
                  >
                    <ZoomIn size={14} aria-hidden="true" />
                    <span>100% detail</span>
                  </button>
                  <button type="button" className={styles.baResetBtn} onClick={resetInspector}>
                    Reset
                  </button>
                  <span className={styles.baReadout}>{readoutText}</span>
                </div>
              </div>
            </div>

            <div className={styles.recipeList}>
              <div className={styles.recipeListKicker}>Lighting Zones Shaped Locally</div>
              {ultimateRetoucherZones.map((zone) => {
                const active = activeZoneId === zone.id;
                return (
                  <button
                    key={zone.id}
                    type="button"
                    aria-pressed={active}
                    className={`${styles.recipeCard} ${active ? styles.recipeCardActive : ""}`.trim()}
                    onClick={() => selectZone(zone.id)}
                  >
                    <span className={styles.recipeNumber}>{zone.number}</span>
                    <div>
                      <div className={styles.recipeTitle}>{zone.title}</div>
                      <p className={styles.recipeDesc}>{zone.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Numbered Local Workflow Rows */}
      <section id="workflow" aria-label="Local desktop workflow" className={styles.sectionPad}>
        <div className={styles.frame}>
          <div className={styles.workflowHead}>
            <span className={styles.monoKicker}>Local Workflow</span>
            <h2 className={styles.sectionDisplay}>Everything runs on your desk, at full resolution.</h2>
            <p className={styles.sectionMutedLead}>
              Designed for portrait photographers who want fast, repeatable dodge-and-burn volume shaping without
              uploading client files.
            </p>
          </div>

          <div className={styles.rowsList}>
            {ultimateRetoucherWorkflowRows.map((row) => (
              <div key={row.number} className={styles.workflowRow}>
                <span className={styles.rowNum}>{row.number}</span>
                <h3 className={styles.rowTitle}>{row.title}</h3>
                <p className={styles.rowDesc}>{row.description}</p>
                <div className={styles.pillGroup}>
                  {row.pills.map((pill) => (
                    <span key={pill} className={styles.surfacePill}>
                      {pill}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* System Specs & Ecosystem */}
      <section id="specs" aria-label="System requirements and ecosystem" className={styles.bandRaised}>
        <div className={`${styles.frame} ${styles.twoColGrid}`}>
          <div className={styles.cardBox}>
            <div>
              <span className={styles.monoKickerAccent}>System Requirements</span>
              <h3 className={styles.cardTitle}>Ultimate Retoucher for Desktop &amp; Mac</h3>
              <p className={styles.cardSub}>
                Lightweight native installers for Windows x64 and macOS Universal (Apple Silicon &amp; Intel), built for
                fast startup and predictable local performance.
              </p>
            </div>
            <dl className={styles.specDl}>
              <div>
                <dt>Version</dt>
                <dd>{displayVersion ?? "Managed via Admin Console"}</dd>
              </div>
              <div>
                <dt>Platform</dt>
                <dd>Windows 10/11 (x64) &amp; macOS 12+</dd>
              </div>
              <div>
                <dt>Input Formats</dt>
                <dd>JPEG, PNG, WebP (24 MP)</dd>
              </div>
              <div>
                <dt>Privacy</dt>
                <dd>100% Local Processing</dd>
              </div>
            </dl>
          </div>

          <div className={styles.cardBox}>
            <div>
              <span className={styles.monoKicker}>Ultimate Retoucher Ecosystem</span>
              <h3 className={styles.cardTitle}>Need skin, teeth, or batch tools?</h3>
              <p className={styles.cardSub}>
                Pair Ultimate Retoucher Desktop &amp; Mac with Browser Studio for Standard and Premium workflows —
                including Skin Retouching, Blemish Removal, and Dodge &amp; Burn.
              </p>
            </div>
            <div className={styles.cardFooterRow}>
              <Link href="/tools" className={styles.btnSecondary}>
                Explore Browser Studio
              </Link>
              <span className={styles.surfacePill}>Standard &amp; Premium Credits</span>
            </div>
          </div>
        </div>
      </section>

      {/* Closing Dark CTA Banner */}
      <section id="cta-banner" aria-label="Download call to action" className={styles.ctaBannerSection}>
        <div className={styles.frame}>
          <div className={styles.ctaBannerDark}>
            <div className={styles.ctaCopyMax}>
              <span className={styles.darkKickerAccent}>Windows x64 &amp; macOS Universal</span>
              <h2 className={styles.darkHeading}>Ready to shape light on your desktop?</h2>
              <p className={styles.ctaBannerLeadDark}>
                Download Ultimate Retoucher{displayVersion ? ` ${displayVersion}` : ""} for Windows or check
                installers for Mac. Keep every portrait on your computer and export full-resolution PNGs in seconds.
              </p>
            </div>
            <div className={styles.heroActionsClean}>
              {windowsDownloadHref ? (
                <a
                  href={windowsDownloadHref}
                  download
                  aria-label={`Download Ultimate Retoucher ${windowsInstaller?.version ?? ""} for Windows`}
                  className={styles.btnBannerPrimary}
                >
                  <DownloadIcon size={16} aria-hidden="true" />
                  <span>Download for Windows</span>
                </a>
              ) : (
                <Link href="/downloads" className={styles.btnBannerPrimary}>
                  <DownloadIcon size={16} aria-hidden="true" />
                  <span>Download for Windows</span>
                </Link>
              )}
              <Link href="/downloads" className={styles.btnBannerSecondary}>
                <DownloadIcon size={16} aria-hidden="true" />
                <span>Mac &amp; installers</span>
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
