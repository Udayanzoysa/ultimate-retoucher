import { useState } from "react";
import { parseRecipe, upgradeRecipe, type RawRecipeV2, type RawSettings } from "../shared/raw.ts";
import { stageCControls, stageCGroups, type StageCGroup } from "../shared/raw-stage-c.ts";
import { ChevronIcon } from "./icons.tsx";
import type { RawControl } from "./raw-panel.tsx";

const labels: Record<StageCGroup, string> = { effects: "Effects", detail: "Detail", optics: "Optics", geometry: "Geometry" };
const framingControls = new Set(["correction", "distortion", "autoCa", "redCyan", "blueYellow"]);
const oppositeEdge: Record<string, string> = { top: "bottom", bottom: "top", left: "right", right: "left" };

export function StageCPanel({ raw, shown, waiting }: { raw: RawControl; shown: RawSettings; waiting: boolean }) {
  const [open, setOpen] = useState<StageCGroup[]>([]);
  const recipe = shown.recipe.v === 2 ? shown.recipe : upgradeRecipe(shown.recipe, shown.wb, shown.upgradeExposure);
  const edit = (group: StageCGroup, key: string, value: number, immediate: boolean) => {
    if (!recipe || waiting) return;
    const candidate = parseRecipe({ ...recipe, [group]: { ...recipe[group], [key]: value } });
    if (candidate) (immediate ? raw.change : raw.move)(candidate);
  };
  const reset = (group: StageCGroup) => {
    if (!recipe || waiting) return;
    const next: RawRecipeV2 = { ...recipe };
    delete next[group];
    raw.change(next);
  };
  return <>{stageCGroups.map((group) => {
    const expanded = open.includes(group);
    const values: Record<string, number> = recipe?.[group] ?? {};
    const locked = raw.framingLocked && (group === "geometry" || group === "optics" &&
      Object.keys(values).some((key) => framingControls.has(key)));
    return (
      <div key={group} className="raw-group" role="group" aria-label={labels[group]}>
        <div className="raw-group-head">
          <button type="button" className="tool-name" aria-expanded={expanded}
            onClick={() => setOpen(expanded ? open.filter((name) => name !== group) : [...open, group])}>
            <ChevronIcon /><span>{labels[group]}</span>
          </button>
          <button type="button" className="button button-quiet button-small" aria-label={"Reset " + labels[group]}
            disabled={waiting || locked || !Object.keys(values).length} onClick={() => reset(group)}>Reset</button>
        </div>
        {expanded && <div className="raw-controls">
          {group === "geometry" && raw.openCrop && <button type="button" className="button button-small"
            disabled={waiting || locked} onClick={raw.openCrop}>Crop on canvas</button>}
          {group === "optics" && shown.state === "ready" && shown.opticsStatus && raw.raw?.recipe.v === 2 &&
            recipe?.optics?.correction === raw.raw.recipe.optics?.correction &&
            <p className="tool-note" role="status">{shown.opticsStatus}</p>}
          {group === "optics" && !!recipe?.optics?.correction &&
            <p className="tool-note">A matched calibration takes precedence for the corrections it covers.</p>}
          {group === "geometry" && locked && <p className="tool-note">Clear hand Heal spots, Fabric marks and the painted Volume mask to change framing.</p>}
          {Object.entries(stageCControls(group)).map(([key, [label, min, max, initial, choices]]) => {
            const value = values[key] ?? initial;
            const disabled = waiting || raw.framingLocked && (group === "geometry" || framingControls.has(key));
            return <label key={key} className="field tool-field">
              <span className="field-label">{label}</span>
              {choices ? <select disabled={disabled} value={value} onChange={(event) => edit(group, key, Number(event.currentTarget.value), true)}>
                {choices.map((choice, index) => <option key={choice} value={index}>{choice}</option>)}
              </select> : max === 1 && min === 0 ? <input type="checkbox" checked={value === 1} disabled={disabled}
                onChange={(event) => edit(group, key, event.currentTarget.checked ? 1 : 0, true)} /> : <>
                <input type="range" min={min} max={group === "geometry" && Object.hasOwn(oppositeEdge, key) ? max - (values[oppositeEdge[key]!] ?? 0) : max} value={value} disabled={disabled}
                  onChange={(event) => edit(group, key, Number(event.currentTarget.value), false)}
                  onPointerUp={raw.settle} onBlur={raw.settle} />
                <output>{value}</output>
              </>}
            </label>;
          })}
        </div>}
      </div>
    );
  })}</>;
}
