import { useId, useState } from "react";
import { parseRecipe, sameRecipe, upgradeRecipe, type RawSettings } from "../shared/raw.ts";
import {
  colorAxes, colorBands, colorControls, colorField, gradingTones, primaries, stageBColorGroups, titled,
  type ColorBand, type ColorGroup,
} from "../shared/raw-stage-b-color.ts";
import type { RawControl } from "./raw-panel.tsx";

export interface ColorTarget {
  mode: "hsl" | "pointColor" | null;
  can: boolean;
  band: ColorBand;
  onBand: (band: ColorBand) => void;
  onToggle: (mode: "hsl" | "pointColor") => void;
  message: string;
}

const labels: Record<ColorGroup, string> = {
  vibrance: "Vibrance", hsl: "Color Mixer", pointColor: "Point Color", colorGrading: "Color Grading",
  calibration: "Camera Calibration", bwMix: "B&W Mix",
};

export function RawStageBColorPanel({ raw, shown, waiting, target }: {
  raw: RawControl; shown: RawSettings; waiting: boolean; target: ColorTarget;
}) {
  const id = useId();
  const [open, setOpen] = useState<ColorGroup[]>([]);
  const [tone, setTone] = useState<typeof gradingTones[number]>("midtones");
  const recipe = shown.recipe.v === 2 ? shown.recipe : upgradeRecipe(shown.recipe, shown.wb, shown.upgradeExposure);
  const update = (group: ColorGroup, values: Record<string, number>, settle: boolean) => {
    if (!recipe || waiting) return;
    const next = parseRecipe({ ...recipe, [group]: values });
    if (next && !sameRecipe(recipe, next)) (settle ? raw.change : raw.move)(next);
  };
  const select = <T extends string>(label: string, items: readonly T[], value: T, change: (value: T) => void) =>
    <label className="field tool-field">
      <span className="field-label">{label}</span>
      <select disabled={waiting} value={value} onChange={(event) => change(event.currentTarget.value as T)}>
        {items.map((item) => <option key={item} value={item}>{titled(item)}</option>)}
      </select>
    </label>;
  return <>{stageBColorGroups.map((group) => {
    const values = recipe?.[group] ?? {};
    const expanded = open.includes(group);
    const panelId = `${id}-${group}`;
    const control = (key: string, label: string) => {
      const [min, max, initial] = colorControls(group)[key]!;
      const value = values[key] ?? initial;
      const set = (next: number, immediate: boolean) => update(group, { ...values, [key]: next }, immediate);
      return <label key={key} className="field tool-field">
        <span className="field-label">{label}</span>
        {key === "enabled"
          ? <input type="checkbox" checked={value === 1} disabled={waiting}
            onChange={(event) => set(event.currentTarget.checked ? 1 : 0, true)} />
          : <>
            <input type="range" min={min} max={max} value={value} aria-valuetext={String(value)} disabled={waiting}
              onInput={(event) => set(event.currentTarget.valueAsNumber, false)}
              onPointerUp={raw.settle} onPointerCancel={raw.settle} onBlur={raw.settle} />
            <output aria-hidden="true">{value}</output>
          </>}
      </label>;
    };
    const eyedropper = (mode: "hsl" | "pointColor") =>
      <button type="button" className="button button-small" disabled={waiting || !target.can}
        aria-pressed={target.mode === mode} onClick={() => target.onToggle(mode)}>
        {mode === "hsl" ? "Select a color band on photo" : "Sample color on photo"}
      </button>;
    const toggle = () => {
      if (expanded && target.mode === group) target.onToggle(target.mode);
      setOpen(expanded ? open.filter((item) => item !== group) : [...open, group]);
    };
    return <div key={group} className="raw-group" role="group" aria-label={labels[group]}>
      <div className="raw-group-head">
        <button type="button" className="tool-name" aria-expanded={expanded} aria-controls={panelId} onClick={toggle}>{labels[group]}</button>
        <button type="button" className="button button-quiet button-small" aria-label={`Reset ${labels[group]}`}
          disabled={waiting || !Object.keys(values).length} onClick={() => update(group, {}, true)}>Reset</button>
      </div>
      {expanded && <div id={panelId} className="raw-controls">
        {group === "vibrance" && control("amount", "Vibrance amount")}
        {group === "hsl" && <>
          {eyedropper("hsl")}
          {select("Color band", colorBands, target.band, target.onBand)}
          {colorAxes.map((axis) => control(colorField(target.band, axis), titled(axis)))}
        </>}
        {group === "pointColor" && <>
          {control("enabled", "Enable Point Color")}
          {eyedropper("pointColor")}
          {control("sampleHue", "Sample hue")}
          {control("sampleSaturation", "Sample saturation")}
          {control("sampleLightness", "Sample lightness")}
          {control("range", "Sample range")}
          {colorAxes.map((axis) => control(axis, titled(axis)))}
        </>}
        {group === "colorGrading" && <>
          {select("Tonal range", gradingTones, tone, setTone)}
          {colorAxes.map((axis) => control(colorField(tone, axis), titled(axis)))}
          {control("blending", "Blending")}
          {control("balance", "Balance")}
        </>}
        {group === "calibration" && <>
          {control("shadowTint", "Shadow tint")}
          {primaries.flatMap((primary) => ["hue", "saturation"].map((axis) =>
            control(colorField(primary, axis), `${titled(primary)} primary ${axis}`)))}
        </>}
        {group === "bwMix" && <>
          {control("enabled", "Convert to black and white")}
          {colorBands.map((band) => control(band, titled(band)))}
        </>}
        {target.mode === group && target.message && <p className="tool-note" role="status">{target.message}</p>}
      </div>}
    </div>;
  })}</>;
}
