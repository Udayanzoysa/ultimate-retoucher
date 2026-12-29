"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import styles from "../studio.module.css";
import b from "./batch.module.css";
import { countWords } from "./batch-words";

export function Pager({ label, page, pages, onChange }: { label: string; page: number; pages: number; onChange: (page: number) => void }) {
  // A page past the end (its photos moved to another status) still needs a way back.
  if (pages < 2 && page === 1) return null;
  return (
    <nav className={b.pager} aria-label={label}>
      <button type="button" className={styles.secondaryButton} disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft size={15} aria-hidden="true" /> Previous
      </button>
      <span>Page {countWords(page)} of {countWords(Math.max(pages, 1))}</span>
      <button type="button" className={styles.secondaryButton} disabled={page >= pages} onClick={() => onChange(page + 1)}>
        Next <ChevronRight size={15} aria-hidden="true" />
      </button>
    </nav>
  );
}
