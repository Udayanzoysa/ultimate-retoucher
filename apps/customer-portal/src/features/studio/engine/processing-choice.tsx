"use client";

import { useId } from "react";
import c from "../controls/controls.module.css";
import type { EngineId } from "./capabilities";
import type { ModeOption } from "./mode-options";

/**
 * Standard or Premium, the same control on every screen. A mode that is not allowed stays reachable with the keyboard,
 * so its reason can be heard: it is only marked disabled and can't be chosen.
 */
export function ProcessingChoice({ label = "Processing", options, value, disabled = false, onChange }: {
  label?: string;
  options: readonly ModeOption[];
  value: EngineId | null;
  disabled?: boolean;
  onChange: (value: EngineId) => void;
}) {
  const id = useId();
  return (
    <fieldset className={c.modes} disabled={disabled}>
      <legend>{label}</legend>
      {options.map((option) => (
        <label key={option.value} className={c.mode} data-off={option.disabled || undefined}>
          <input type="radio" name={id} checked={option.value === value}
            aria-disabled={option.disabled || undefined} aria-describedby={`${id}-${option.value}`}
            onChange={() => { if (!option.disabled && option.value !== value) onChange(option.value); }} />
          <span className={c.modeName}>{option.name}</span>
          <span id={`${id}-${option.value}`} className={c.modeDetail}>{option.reason ?? option.detail}</span>
        </label>
      ))}
    </fieldset>
  );
}
