"use client";

import { ArrowLeft, CloudUpload, Images } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { useCustomerSession } from "@/components/customer-shell";
import { PlanBadge } from "@/components/plan-badge";
import styles from "../studio.module.css";
import b from "./batch.module.css";
import type { ListedPhoto } from "./batch-run";
import { countWords } from "./batch-words";
import { batchAccept } from "./file-check";

export function BatchHeader({ title, back, children }: {
  title: string;
  back: { href: string; label: string };
  children?: ReactNode;
}) {
  const { user } = useCustomerSession();
  return (
    <header className={styles.header}>
      <div className={styles.headerTitle}>
        <Link href={back.href} className={styles.secondaryButton}><ArrowLeft size={17} aria-hidden="true" />{back.label}</Link>
        <div className={styles.titleCopy}><span>Photo studio</span><h1 id="batch-title">{title}</h1></div>
      </div>
      <div className={styles.headerActions}><PlanBadge plan={user.plan} />{children}</div>
    </header>
  );
}

/** Many photos at once, by the picker or by dropping them here. */
export function PhotosDrop({ label, compact = false, disabled = false, onPick }: {
  label: string;
  compact?: boolean;
  disabled?: boolean;
  onPick: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  return (
    <div className={compact ? styles.compactDrop : `${styles.drop} ${b.drop}`} data-dragging={dragging}
      onDragOver={(event) => { event.preventDefault(); if (!disabled) setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const files = [...event.dataTransfer.files];
        if (!disabled && files.length) onPick(files);
      }}>
      <input ref={input} type="file" multiple hidden aria-label={label} accept={batchAccept} disabled={disabled} onChange={(event) => {
        const files = [...event.currentTarget.files ?? []];
        event.currentTarget.value = "";
        if (files.length) onPick(files);
      }} />
      {!compact && <>
        <span className={styles.dropIcon}><Images aria-hidden="true" size={28} /></span>
        <div><h2>Drop your photos here</h2><p>The same tools are used on every photo.</p></div>
      </>}
      <button type="button" className={compact ? styles.secondaryButton : styles.primaryButton} disabled={disabled}
        onClick={() => input.current?.click()}>
        <CloudUpload size={16} aria-hidden="true" />{label}
      </button>
      {!compact && <small>JPEG, PNG or WebP · Up to 64 MB each</small>}
    </div>
  );
}

const listed = 20;

/** Photos with what went wrong; a long list is cut and the rest counted. */
export function PhotoNotes({ title, photos }: { title: string; photos: ListedPhoto[] }) {
  if (!photos.length) return null;
  return (
    <div className={b.notes}>
      <h2>{title} ({countWords(photos.length)})</h2>
      <ul>{photos.slice(0, listed).map(({ name, message }, index) => <li key={index}><strong>{name}</strong> {message}</li>)}</ul>
      {photos.length > listed && <p>And {countWords(photos.length - listed)} more.</p>}
    </div>
  );
}
