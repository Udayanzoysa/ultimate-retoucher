"use client";

import type { ReactNode } from "react";
import p from "./panel.module.css";

export function StudioPanel({ loading, failure, empty, onRetry, children }: {
  loading: boolean;
  failure: boolean;
  empty: boolean;
  onRetry: () => void;
  children?: ReactNode;
}) {
  return (
    <aside className={p.panel} aria-label="Editing tools">
      <h2 className={p.title}>Retouch</h2>
      {loading && <div role="status" className={p.skeletons}><span /><span /><span /><span /></div>}
      {failure && <div className={p.message} role="alert">Tools couldn’t load. <button type="button" onClick={onRetry}>Retry</button></div>}
      {empty && <p className={p.message}>No editing operations are available.</p>}
      {children}
    </aside>
  );
}
