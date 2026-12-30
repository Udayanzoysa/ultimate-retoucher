"use client";

import type { ReactNode } from "react";
import p from "./panel.module.css";

/** The frame of the panel: a title for the one view it shows, and that view. */
export function StudioPanel({ id, label = "Editing tools", title = "Retouch", titleEnd, loading = false, failure = false, empty = false, onRetry, children }: {
  id?: string;
  label?: string;
  title?: string;
  /** What stands after the title, in its row. */
  titleEnd?: ReactNode;
  loading?: boolean;
  failure?: boolean;
  empty?: boolean;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  return (
    <aside id={id} className={p.panel} aria-label={label}>
      <div className={p.titleRow}><h2 className={p.title}>{title}</h2>{titleEnd}</div>
      {loading && <div role="status" className={p.skeletons}><span /><span /><span /><span /></div>}
      {failure && <div className={p.message} role="alert">Tools couldn’t load. <button type="button" onClick={onRetry}>Retry</button></div>}
      {empty && <p className={p.message}>No editing operations are available.</p>}
      {children}
    </aside>
  );
}
