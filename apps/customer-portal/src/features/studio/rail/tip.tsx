"use client";

import { useEffect, useState, type ReactNode } from "react";
import tips from "./tips.module.css";

export type TipPlace = "below" | "belowEnd" | "left";

/**
 * A control with its tip. The two are siblings in a host, so the tip is never inside the control. `id`: the tip describes
 * the control (give the control `aria-describedby={id}`); without it the tip only repeats the name.
 * The style sheet shows the tip on hover and on keyboard focus. Escape, a click and a touch put it away until the pointer
 * or the focus leaves; a finger or a pen leaves the hover state behind when it lifts, so there only the focus counts.
 */
export function Tip({ text, place, id, className, children }: {
  text: string; place: TipPlace; id?: string; className?: string; children: ReactNode;
}) {
  const [off, setOff] = useState(false);
  const [over, setOver] = useState(false);

  // Escape also puts away a tip the pointer shows while the focus is somewhere else.
  useEffect(() => {
    if (!over) return;
    const putAway = (event: KeyboardEvent) => { if (event.key === "Escape") setOff(true); };
    document.addEventListener("keydown", putAway);
    return () => document.removeEventListener("keydown", putAway);
  }, [over]);

  return (
    <span className={`${tips.host}${className ? ` ${className}` : ""}`} data-tip={off ? "off" : undefined}
      onPointerEnter={() => setOver(true)}
      onPointerLeave={(event) => {
        setOver(false);
        if (event.pointerType === "mouse") setOff(false);
      }}
      onPointerDown={(event) => { if (event.pointerType !== "mouse") setOff(true); }}
      onClick={() => setOff(true)}
      onKeyDown={(event) => { if (event.key === "Escape") setOff(true); }}
      onBlur={() => setOff(false)}>
      {children}
      <span className={`${tips.tip} ${tips[place]}`} {...(id ? { id, role: "tooltip" } : { "aria-hidden": true })}>{text}</span>
    </span>
  );
}
