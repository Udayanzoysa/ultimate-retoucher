"use client";

import Link from "next/link";
import { useEffect, useId, useRef } from "react";
import { closeHandlers } from "../../../components/dialog-close";
import { engineInfo, type Capabilities } from "../engine/capabilities";
import styles from "../studio.module.css";
import type { SelectionMode } from "./draft";
import type { Quote } from "./selection-api";
import { creditsLine, engineLine, photosLine, quoteTitle, shownEngine, skippedLine, toolsLine } from "./selection-words";

/** What will run, where and for how much, before anything starts. Open while there is a quote. */
export function QuoteDialog({ mode = "photo", retry = false, notice, quote, capabilities, starting, progress, problem, onStart, onBack }: {
  mode?: SelectionMode;
  /** The quote is for a batch's failed photos. */
  retry?: boolean;
  /** Why this price is shown again, said above it. */
  notice?: string;
  quote: Quote | null;
  capabilities: Capabilities | undefined;
  starting: boolean;
  /** How far a start that goes in steps is. */
  progress?: string;
  /** Why Start got no answer; it can be pressed again. */
  problem?: string;
  onStart: () => void;
  onBack: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const open = Boolean(quote);
  const simulated = Boolean(quote && engineInfo(capabilities, quote.engine).simulated);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);

  return (
    <dialog className={styles.confirmation} ref={dialog} aria-labelledby={`${id}-title`} aria-describedby={`${id}-detail`}
      {...closeHandlers(starting && open, onBack)}>
      {quote && <>
        <h2 id={`${id}-title`}>{quoteTitle(mode, retry)}</h2>
        <div id={`${id}-detail`}>
          {notice && <p role="alert" className={styles.warning}>{notice}</p>}
          <p><strong>{shownEngine(quote.engine, simulated)}</strong><br />{engineLine(quote.engine, simulated)}</p>
          {mode === "batch" && <p>{photosLine(quote)}</p>}
          <p>Tools: {toolsLine(quote.tools.map((tool) => tool.id), capabilities)}</p>
          {quote.skipped.length > 0 && <p>Not applied: {skippedLine(quote.skipped, capabilities)}</p>}
          <p>{mode === "batch" && "Total: "}{creditsLine(quote)}{!quote.enough && <> <Link href="/buy">Buy credits</Link></>}</p>
        </div>
        {progress && <p role="status">{progress}</p>}
        {problem && <p role="alert" className={styles.warning}>{problem}</p>}
        <form method="dialog">
          <button type="submit" className={styles.secondaryButton} disabled={starting}>Back</button>
          <button type="button" className={styles.primaryButton} disabled={!quote.enough || starting} onClick={onStart}>
            {starting ? "Starting…" : "Start"}
          </button>
        </form>
      </>}
    </dialog>
  );
}
