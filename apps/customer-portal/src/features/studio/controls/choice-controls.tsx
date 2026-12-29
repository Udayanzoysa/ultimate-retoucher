"use client";

import { useId } from "react";
import c from "./controls.module.css";
import { pressSegment, segmentAttributes } from "./segment";

export function Switch({ label, checked, disabled = false, onChange }: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className={c.switchLine}>
      <label className={c.fieldLabel} htmlFor={id}>{label}</label>
      <button id={id} type="button" role="switch" className={c.switch} aria-checked={checked} disabled={disabled}
        onClick={() => onChange(!checked)} />
    </div>
  );
}

/** A tick with its name; `describedBy` names the element that says why it is disabled. */
export function Checkbox({ label, checked, disabled = false, describedBy, onChange }: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  describedBy?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={c.checkbox}>
      <input type="checkbox" checked={checked} disabled={disabled} aria-describedby={describedBy}
        onChange={(event) => onChange(event.currentTarget.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Select({ label, value, options, disabled = false, onChange }: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className={c.field}>
      <label className={c.fieldLabel} htmlFor={id}>{label}</label>
      <select id={id} value={value} disabled={disabled} onChange={(event) => onChange(event.currentTarget.value)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}

export function Segmented<T extends string>({ label, options, value, disabled = false, fill = false, controls, onChange }: {
  label: string;
  /** A disabled option can name the element that says why (`describedBy`). */
  options: readonly { value: T; label: string; disabled?: boolean; describedBy?: string }[];
  value: T | null;
  disabled?: boolean;
  /** Takes the whole width, for long labels. */
  fill?: boolean;
  controls?: string;
  onChange: (value: T) => void;
}) {
  return (
    <div className={fill ? `${c.segmented} ${c.segmentedFill}` : c.segmented} role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" className={c.segment} aria-pressed={option.value === value}
          aria-controls={controls} {...segmentAttributes(option, disabled)}
          onClick={() => pressSegment(option, value, onChange)}>{option.label}</button>
      ))}
    </div>
  );
}
