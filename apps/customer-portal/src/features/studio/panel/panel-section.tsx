"use client";

import { ChevronRight } from "lucide-react";
import { useId, type ReactNode } from "react";
import p from "./panel.module.css";

export function PanelSection({ name, cost, costNote, open, disabled, onToggle, headEnd, children }: {
  name: string;
  cost?: string;
  /** Words under the price, read with it. */
  costNote?: string | null;
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  headEnd?: ReactNode;
  children?: ReactNode;
}) {
  const bodyId = useId();
  const costId = `${bodyId}-cost`;
  return (
    <div className={p.section} role="group" aria-label={name}>
      <div className={p.head}>
        <button type="button" className={p.name} aria-expanded={open} aria-controls={bodyId} disabled={disabled}
          {...(cost ? { "aria-describedby": costId } : {})}
          onClick={onToggle}><ChevronRight size={16} aria-hidden="true" className={p.chevron} /><span title={name}>{name}</span>
        </button>
        {cost && <span id={costId} className={p.cost}>{cost}{costNote && <small>{costNote}</small>}</span>}
        {headEnd}
      </div>
      {open && <div id={bodyId} className={p.body}>{children}</div>}
    </div>
  );
}
