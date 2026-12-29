"use client";

import { Check, RotateCcw } from "lucide-react";
import { useId, useState } from "react";
import type { ManualAdjustmentKey, ManualAdjustments as AdjustmentValues } from "./api";
import { Segmented } from "./controls/choice-controls";
import { ToolSlider } from "./controls/tool-slider";
import styles from "./manual-adjustments.module.css";
import studio from "./studio.module.css";

type Slider = { key: ManualAdjustmentKey; label: string; min?: number };

const groups: { label: string; sliders: Slider[] }[] = [
  { label: "Light", sliders: [
    { key: "exposure", label: "Exposure" },
    { key: "brilliance", label: "Brilliance" },
    { key: "highlights", label: "Highlights" },
    { key: "shadows", label: "Shadows" },
    { key: "contrast", label: "Contrast" },
    { key: "brightness", label: "Brightness" },
    { key: "blackPoint", label: "Black point" }, // colour-ok: label text, not a colour
  ] },
  { label: "Color", sliders: [
    { key: "saturation", label: "Saturation" },
    { key: "vibrance", label: "Vibrance" },
    { key: "warmth", label: "Warmth" },
    { key: "tint", label: "Tint" },
  ] },
  { label: "Detail", sliders: [
    { key: "sharpness", label: "Sharpness", min: 0 },
    { key: "definition", label: "Definition" },
    { key: "noiseReduction", label: "Noise reduction", min: 0 },
    { key: "vignette", label: "Vignette" },
  ] },
];

type Props = {
  values: AdjustmentValues;
  disabled: boolean;
  canReset: boolean;
  canApply: boolean;
  isRetry: boolean;
  status?: string;
  error?: string;
  onChange: (key: ManualAdjustmentKey, value: number) => void;
  onReset: () => void;
  onApply: () => void;
};

export function ManualAdjustments({ values, disabled, canReset, canApply, isRetry, status, error, onChange, onReset, onApply }: Props) {
  const [group, setGroup] = useState(groups[0]);
  const slidersId = useId();

  return (
    <>
      <Segmented label="Adjustment categories" options={groups.map((option) => ({ value: option.label, label: option.label }))}
        value={group.label} controls={slidersId}
        onChange={(label) => setGroup(groups.find((option) => option.label === label) ?? groups[0])} />
      <div id={slidersId} className={styles.sliders} role="group" aria-label={`${group.label} adjustments`}>
        {group.sliders.map(({ key, label, min = -100 }) => {
          const value = values[key] ?? 0;
          return (
            <ToolSlider key={key} label={label} value={value} min={min} max={100} fallback={0}
              valueText={value > 0 && min < 0 ? `+${value}` : String(value)} disabled={disabled}
              onChange={(next) => onChange(key, next)} />
          );
        })}
      </div>
      {status && <p className={styles.status} role="status">{status}</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}>
        <button type="button" className={studio.secondaryButton} disabled={!canReset || disabled} onClick={onReset}>
          <RotateCcw aria-hidden="true" size={14} /> Reset
        </button>
        <button type="button" className={studio.primaryButton} disabled={!canApply || disabled} onClick={onApply}>
          <Check aria-hidden="true" size={15} /> {isRetry ? "Retry apply" : "Apply"}
        </button>
      </div>
    </>
  );
}
