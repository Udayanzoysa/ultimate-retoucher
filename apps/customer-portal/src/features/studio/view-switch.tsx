"use client";

import { ChevronsLeftRight, Columns2 } from "lucide-react";
import type { CompareMode } from "./compare-canvas";
import styles from "./studio.module.css";

const views = [
  { id: "original", modes: ["original"] },
  { id: "result", modes: ["result"] },
  { id: "compare", modes: ["slider", "side"] },
] as const;

/**
 * What the stage shows of a finished edit: the original, the result, or both to compare (with a divider, or side by side).
 * It sits above the photo, where the desktop app has it, so the photo keeps the room.
 */
export function ViewSwitch({ mode, originalLabel = "Original", onChange }: {
  mode: CompareMode;
  originalLabel?: string;
  onChange: (mode: CompareMode) => void;
}) {
  const comparing = mode === "slider" || mode === "side";
  const names = { original: originalLabel, result: "Result", compare: "Compare" };
  return (
    <div className={styles.viewSwitch}>
      <div className={styles.viewChoices} role="group" aria-label="View">
        {views.map(({ id, modes }) => (
          <button key={id} type="button" aria-pressed={(modes as readonly string[]).includes(mode)}
            onClick={() => { if (!(modes as readonly string[]).includes(mode)) onChange(modes[0]); }}>{names[id]}</button>
        ))}
      </div>
      {comparing && <div className={styles.viewChoices} role="group" aria-label="Compare layout">
        <button type="button" aria-pressed={mode === "slider"} aria-label="Divider" title="Divider" onClick={() => onChange("slider")}>
          <ChevronsLeftRight size={15} aria-hidden="true" />
        </button>
        <button type="button" aria-pressed={mode === "side"} aria-label="Side by side" title="Side by side" onClick={() => onChange("side")}>
          <Columns2 size={15} aria-hidden="true" />
        </button>
      </div>}
    </div>
  );
}
