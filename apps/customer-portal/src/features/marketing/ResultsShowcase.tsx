"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { clampSplit, stepSplit } from "@/components/before-after-state";
import { compareResultCards, type CompareResultCard } from "./catalog-data";
import styles from "./homepage.module.css";

function ResultCompareCard({ card }: { card: CompareResultCard }) {
  const [split, setSplit] = useState(50);

  function updateFromPointer(event: PointerEvent<HTMLElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    setSplit(Math.max(4, Math.min(96, clampSplit(((event.clientX - rect.left) / rect.width) * 100))));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setSplit((prev) => Math.max(4, stepSplit(prev, -6)));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setSplit((prev) => Math.min(96, stepSplit(prev, 6)));
    } else if (event.key === "Home") {
      event.preventDefault();
      setSplit(50);
    }
  }

  return (
    <article
      tabIndex={0}
      role="slider"
      aria-label={`${card.title} before and after comparison`}
      aria-valuemin={4}
      aria-valuemax={96}
      aria-valuenow={split}
      aria-valuetext={`${split}% Original, ${100 - split}% Result`}
      className={styles.compareCard}
      onPointerDown={updateFromPointer}
      onPointerMove={updateFromPointer}
      onPointerLeave={() => setSplit(50)}
      onKeyDown={handleKeyDown}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- static showcase comparison portrait */}
      <img
        src={card.resultImage}
        alt={card.alt}
        className={`${styles.compareImg} ${card.useFilterFallback ? styles.compareResultFilter : ""}`.trim()}
      />

      <div
        className={styles.compareBeforeWrap}
        style={{ clipPath: `inset(0 ${(100 - split).toFixed(1)}% 0 0)` }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- static original comparison layer */}
        <img
          src={card.originalImage}
          alt=""
          aria-hidden="true"
          className={`${styles.compareImg} ${card.useFilterFallback ? styles.compareOriginalFilter : ""}`.trim()}
        />
      </div>

      <div
        aria-hidden="true"
        className={styles.compareDivider}
        style={{ left: `${split.toFixed(1)}%` }}
      />

      <div className={styles.compareHoverPills} aria-hidden="true">
        <span className={styles.comparePillOriginal}>Original</span>
        <span className={styles.comparePillResult}>Result</span>
      </div>

      <div className={styles.compareCaption}>
        <h3>{card.title}</h3>
        <p>{card.description}</p>
      </div>
    </article>
  );
}

export function ResultsShowcase() {
  const [cards, setCards] = useState<CompareResultCard[]>(compareResultCards);

  function rotatePrev() {
    setCards((prev) => [prev[prev.length - 1], ...prev.slice(0, prev.length - 1)]);
  }

  function rotateNext() {
    setCards((prev) => [...prev.slice(1), prev[0]]);
  }

  return (
    <section id="results" aria-label="Before and after results" className={styles.sectionBlock}>
      <div className={styles.sectionContainer}>
        <div className={styles.resultsHead}>
          <p className={styles.resultsKicker}>Before &amp; After</p>
          <h2 className={styles.displaySectionHeading}>Results You Can See</h2>
          <p className={styles.sectionSublead}>
            Compare original shots with retouched images — hover any portrait to expand and compare.
          </p>
        </div>

        <div className={styles.resultsCarousel}>
          <button
            type="button"
            aria-label="Previous result"
            className={styles.carouselBtn}
            onClick={rotatePrev}
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </button>

          <div className={styles.resultsTrack}>
            {cards.map((card) => (
              <ResultCompareCard key={card.id} card={card} />
            ))}
          </div>

          <button
            type="button"
            aria-label="Next result"
            className={styles.carouselBtn}
            onClick={rotateNext}
          >
            <ChevronRight size={20} aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
