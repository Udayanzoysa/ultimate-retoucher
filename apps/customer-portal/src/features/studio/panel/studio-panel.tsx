"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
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
  const panel = useRef<HTMLElement>(null);
  const titleRow = useRef<HTMLDivElement>(null);
  // The panel scrolls inside itself, and its place would stay when it shows another view. So a view opened from outside
  // the panel (the rail, Versions) starts at its title. When a control of the panel changed the view, that control has
  // the focus and stays where it is. In one column the page scrolls, not the panel, and nothing moves.
  useLayoutEffect(() => {
    const frame = panel.current;
    if (!frame || getComputedStyle(frame).overflowY === "visible" || frame.contains(document.activeElement)) return;
    titleRow.current?.scrollIntoView({ block: "nearest" });
  }, [title]);

  return (
    <aside id={id} ref={panel} className={p.panel} aria-label={label}>
      <div ref={titleRow} className={p.titleRow}><h2 className={p.title}>{title}</h2>{titleEnd}</div>
      {loading && <div role="status" className={p.skeletons}><span /><span /><span /><span /></div>}
      {failure && <div className={p.message} role="alert">Tools couldn’t load. <button type="button" onClick={onRetry}>Retry</button></div>}
      {empty && <p className={p.message}>No editing operations are available.</p>}
      {children}
    </aside>
  );
}
