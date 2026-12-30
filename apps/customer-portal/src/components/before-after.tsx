"use client";

import { ChevronsLeftRight, RotateCcw, Search } from "lucide-react";
import Image from "next/image";
import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import styles from "./before-after.module.css";
import { clampSplit, otherSide, sideLabel, viewModeLabel, type CompareViewMode } from "./before-after-state";

type BeforeAfterProps = {
  original: string;
  result: string;
  alt: string;
  width: number;
  height: number;
  caption: string;
  defaultMode?: CompareViewMode;
  allowZoom?: boolean;
  priority?: boolean;
  objectPosition?: string;
  className?: string;
};

const modes: CompareViewMode[] = ["original", "split", "result"];

export function BeforeAfter({
  original,
  result,
  alt,
  width,
  height,
  caption,
  defaultMode = "split",
  allowZoom = true,
  priority = false,
  objectPosition = "center 30%",
  className = "",
}: BeforeAfterProps) {
  const [mode, setMode] = useState<CompareViewMode>(defaultMode);
  const [split, setSplit] = useState(50);
  const [zoomed, setZoomed] = useState(false);
  const dragging = useRef<{ active: boolean; pointerId: number | null; startX: number; startY: number }>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
  });

  const stageStyle = {
    "--split": `${split}%`,
    "--photo-pos": objectPosition,
    aspectRatio: `${width} / ${height}`,
  } as CSSProperties;

  function updateFromPointer(clientX: number, target: HTMLElement) {
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0) return;
    setSplit(clampSplit(((clientX - rect.left) / rect.width) * 100));
  }

  function onStagePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (mode !== "split") return;
    dragging.current = {
      active: false,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
  }

  function onStagePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (mode !== "split" || dragging.current.pointerId !== event.pointerId) return;
    const dx = Math.abs(event.clientX - dragging.current.startX);
    const dy = Math.abs(event.clientY - dragging.current.startY);
    if (!dragging.current.active && (dx > 4 || event.pointerType === "mouse")) {
      if (dx >= dy) {
        dragging.current.active = true;
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          /* synthetic or detached pointer */
        }
      }
    }
    if (dragging.current.active) {
      updateFromPointer(event.clientX, event.currentTarget);
    }
  }

  function onStagePointerUp(event: PointerEvent<HTMLDivElement>) {
    if (dragging.current.pointerId !== event.pointerId) return;
    if (dragging.current.active) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        /* already released */
      }
    }
    dragging.current = { active: false, pointerId: null, startX: 0, startY: 0 };
  }

  function resetComparison() {
    setMode("split");
    setSplit(50);
    setZoomed(false);
  }

  return (
    <figure className={`${styles.figure} ${className}`.trim()}>
      <div
        className={`${styles.stage} ${mode === "split" ? styles.stageSplit : styles.stageSingle} ${zoomed ? styles.zoomed : ""}`.trim()}
        style={stageStyle}
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onPointerCancel={onStagePointerUp}
        onClick={mode === "split" ? undefined : () => setMode(otherSide(mode))}
      >
        {mode === "split" ? (
          <>
            <Image
              src={result}
              alt={`${alt}, Result`}
              fill
              priority={priority}
              sizes="(max-width: 900px) 92vw, 500px"
              className={styles.img}
            />
            <div className={styles.originalLayer}>
              <Image
                src={original}
                alt={`${alt}, Original`}
                fill
                priority={priority}
                sizes="(max-width: 900px) 92vw, 500px"
                className={styles.img}
              />
            </div>
            <span className={`${styles.badge} ${styles.badgeLeft}`} aria-hidden="true">Original</span>
            <span className={`${styles.badge} ${styles.badgeRight}`} aria-hidden="true">Result</span>
            <div className={styles.divider} aria-hidden="true">
              <span className={styles.handle}>
                <ChevronsLeftRight size={17} />
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              className={styles.range}
              aria-label="Before and after comparison divider"
              aria-valuetext={`${split}% Original, ${100 - split}% Result`}
              onChange={(event) => setSplit(clampSplit(Number(event.target.value)))}
            />
          </>
        ) : (
          <>
            <Image
              src={mode === "original" ? original : result}
              alt={`${alt}, ${sideLabel(mode)}`}
              fill
              priority={priority}
              sizes="(max-width: 900px) 92vw, 500px"
              className={styles.img}
            />
            <span
              className={`${styles.badge} ${mode === "original" ? styles.badgeLeft : styles.badgeRight}`}
              aria-hidden="true"
            >
              {sideLabel(mode)}
            </span>
          </>
        )}
      </div>

      <figcaption className={styles.figcaption}>
        <div className={styles.controls}>
          <div className={styles.modeGroup} role="group" aria-label="Comparison view">
            {modes.map((item) => (
              <button
                key={item}
                type="button"
                className={styles.ctrlBtn}
                aria-pressed={item === mode}
                onClick={() => setMode(item)}
              >
                {viewModeLabel(item)}
              </button>
            ))}
          </div>

          {allowZoom && (
            <button
              type="button"
              className={styles.secondaryBtn}
              aria-pressed={zoomed}
              onClick={() => setZoomed((value) => !value)}
            >
              <Search size={13} aria-hidden="true" />
              {zoomed ? "Fit" : "100% detail"}
            </button>
          )}

          {(split !== 50 || mode !== "split" || zoomed) && (
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={resetComparison}
              aria-label="Reset comparison"
            >
              <RotateCcw size={13} aria-hidden="true" />
              Reset
            </button>
          )}

          <span className={styles.status} aria-live="polite">
            {mode === "split" ? `${split}% / ${100 - split}%` : `Showing ${sideLabel(mode)}`}
          </span>
        </div>

        <span className={styles.caption}>{caption}</span>
      </figcaption>
    </figure>
  );
}

