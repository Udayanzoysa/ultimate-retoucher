"use client";

import { useId } from "react";
import c from "./controls.module.css";
import { keyedValue, resetValue } from "./slider-keys";

/** A native range slider with its number, as in the PC app. Keys and double-click follow `slider-keys`. */
export function ToolSlider({ label, value, min, max, fallback, disabled = false, valueText, onChange }: {
  label: string;
  value: number;
  min: number;
  max: number;
  /** The starting value, put back by a double-click. */
  fallback: number;
  disabled?: boolean;
  valueText?: string;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className={c.slider}>
      <div className={c.sliderHead}>
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className={c.sliderValue} aria-hidden="true">{valueText ?? value}</output>
      </div>
      <input id={id} type="range" min={min} max={max} step={1} value={value} disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
        onKeyDown={(event) => {
          const next = keyedValue(event, value, min, max);
          if (next === null) return;
          event.preventDefault();
          if (next !== value) onChange(next);
        }}
        onDoubleClick={() => {
          const next = resetValue(value, fallback, disabled);
          if (next !== null) onChange(next);
        }} />
    </div>
  );
}
