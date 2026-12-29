"use client";

import { CloudUpload, ImagePlus, LoaderCircle } from "lucide-react";
import { useId, useRef, useState } from "react";
import { acceptList, RAW_WORDS } from "./camera-raw/raw-file";
import styles from "./studio.module.css";

function percent({ sent, total }: { sent: number; total: number }) {
  return total > 0 ? Math.min(100, Math.floor((sent / total) * 100)) : 0;
}

export function FileDrop({
  label,
  onSelect,
  pending,
  compact = false,
  progress,
}: {
  label: string;
  onSelect: (file: File) => void;
  pending: boolean;
  compact?: boolean;
  /** A Camera RAW going up in pieces: how much of it the server holds. */
  progress?: { sent: number; total: number };
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  return (
    <div
      className={compact ? styles.compactDrop : styles.drop}
      data-dragging={dragging}
      onDragOver={(event) => { event.preventDefault(); if (!pending) setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file && !pending) onSelect(file);
      }}
    >
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        hidden
        accept={acceptList()}
        disabled={pending}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) onSelect(file);
        }}
      />
      {!compact && <span className={styles.dropIcon}>{pending ? <LoaderCircle aria-hidden="true" size={28} /> : <ImagePlus aria-hidden="true" size={28} />}</span>}
      {!compact && <div><h2>Drop a photo to begin</h2><p>Start with an original from your device.</p></div>}
      <button
        className={compact ? styles.secondaryButton : styles.primaryButton}
        type="button"
        disabled={pending}
        aria-controls={inputId}
        onClick={() => inputRef.current?.click()}
      >
        {pending ? <LoaderCircle size={16} aria-hidden="true" /> : <CloudUpload size={16} aria-hidden="true" />}
        {pending ? (progress ? `Uploading… ${percent(progress)}%` : "Uploading…") : label}
      </button>
      {pending && progress && <progress className={styles.progress} value={progress.sent} max={progress.total || 1} aria-label="Upload progress" />}
      {!compact && <small>{RAW_WORDS.dropHint}</small>}
    </div>
  );
}
