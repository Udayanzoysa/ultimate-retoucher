"use client";

import { LoaderCircle, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { StudioImage } from "../api";
import { Segmented, Select } from "../controls/choice-controls";
import c from "../controls/controls.module.css";
import { ToolSlider } from "../controls/tool-slider";
import p from "../panel/panel.module.css";
import styles from "../studio.module.css";
import type { RawStage } from "./develop-state";
import {
  cameraName, DEFAULT_RECIPE, developFingerprint, developParams, exposureLabel, OUTPUT_OPTIONS, SECTION_WORDS,
  type DevelopParams, type RawRecipe, type WbMode,
} from "./recipe";
import { pendingChange } from "./pending-change";
import r from "./camera-raw.module.css";

const WB_OPTIONS: { value: WbMode; label: string }[] = [
  { value: "asShot", label: SECTION_WORDS.asShot },
  { value: "auto", label: SECTION_WORDS.auto },
  { value: "daylight", label: SECTION_WORDS.daylight },
];

/** How long a slider stays still before its value is developed. */
const SLIDER_QUIET_MS = 300;

/**
 * The Camera RAW section: the camera, the develop state, and the recipe controls. Every change is a new development:
 * a slider asks for it after 300 ms of quiet, a select, a segment or Reset at once. A slider change still waiting when
 * the section goes away (a develop answer opens a new job page) is asked for then, not dropped.
 */
export function CameraRawSection({ image, params, disabled, stage, failure, onChange, onRetry }: {
  image: StudioImage;
  params: DevelopParams;
  disabled: boolean;
  stage: RawStage;
  failure?: { text: string; retry: boolean };
  onChange: (params: DevelopParams) => void;
  onRetry: () => void;
}) {
  // What the controls show: the customer's latest settings until the workspace's own settings move on.
  const from = developFingerprint(params, image.id);
  const [draft, setDraft] = useState<{ from: string; value: DevelopParams } | null>(null);
  const shown = draft && draft.from === from ? draft.value : params;
  const latestOnChange = useRef(onChange);
  const [change] = useState(() => pendingChange<DevelopParams>(SLIDER_QUIET_MS, (next) => latestOnChange.current(next)));
  useEffect(() => { latestOnChange.current = onChange; }, [onChange]);
  useEffect(() => () => change.flush(), [change]);

  const raw = image.raw;
  if (!raw) return null;
  const profiles = raw.profiles.length ? raw.profiles : [{ id: "neutral", name: SECTION_WORDS.neutral }];
  const onlyNeutral = profiles.every((profile) => profile.id === "neutral");
  const resetParams = developParams(DEFAULT_RECIPE, "srgb");
  const isDefault = developFingerprint(shown, image.id) === developFingerprint(resetParams, image.id);

  /** A select, a segment or Reset: developed at once. */
  function changeNow(next: DevelopParams) {
    setDraft({ from, value: next });
    change.now(next);
  }

  /** A slider: shown at once, developed after the quiet time. */
  function changeSoon(next: DevelopParams) {
    setDraft({ from, value: next });
    change.soon(next);
  }

  const withRecipe = (recipe: RawRecipe): DevelopParams => developParams(recipe, shown.output.colourSpace);
  const { recipe } = shown;

  return (
    <>
      <p className={r.camera}>{cameraName(raw.camera)}</p>
      {stage === "developing" && <p className={styles.pending} role="status">
        <LoaderCircle size={16} aria-hidden="true" />{SECTION_WORDS.developing}
      </p>}
      {stage === "failed" && failure && <div className={r.failure} role="alert">
        <p className={styles.warning}>{failure.text}</p>
        <p className={p.description}>{SECTION_WORDS.lightroom}</p>
        {failure.retry && <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} disabled={disabled}
          onClick={() => { change.cancel(); onRetry(); }}>Try again</button>}
      </div>}
      <Select label={SECTION_WORDS.profile} value={recipe.profile} disabled={disabled}
        options={profiles.map((profile) => ({ value: profile.id, label: profile.name }))}
        onChange={(profile) => changeNow(withRecipe({ ...recipe, profile }))} />
      {onlyNeutral && <p className={p.description}>{SECTION_WORDS.noProfile}</p>}
      <div className={r.group}>
        <span className={c.fieldLabel} aria-hidden="true">{SECTION_WORDS.whiteBalance}</span>
        <Segmented label={SECTION_WORDS.whiteBalance} options={WB_OPTIONS} value={recipe.wb.mode} disabled={disabled}
          onChange={(mode) => changeNow(withRecipe({ ...recipe, wb: { ...recipe.wb, mode } }))} />
      </div>
      <ToolSlider label={SECTION_WORDS.warmth} value={recipe.wb.warmth} min={-100} max={100} fallback={0} disabled={disabled}
        onChange={(warmth) => changeSoon(withRecipe({ ...recipe, wb: { ...recipe.wb, warmth } }))} />
      <ToolSlider label={SECTION_WORDS.tint} value={recipe.wb.tint} min={-100} max={100} fallback={0} disabled={disabled}
        onChange={(tint) => changeSoon(withRecipe({ ...recipe, wb: { ...recipe.wb, tint } }))} />
      <ToolSlider label={SECTION_WORDS.exposure} value={Math.round(recipe.exposure * 10)} min={-20} max={20} fallback={0}
        disabled={disabled} valueText={exposureLabel(Math.round(recipe.exposure * 10) / 10)}
        onChange={(tenths) => changeSoon(withRecipe({ ...recipe, exposure: tenths / 10 }))} />
      <Select label={SECTION_WORDS.output} value={shown.output.colourSpace} options={OUTPUT_OPTIONS} disabled={disabled}
        onChange={(space) => {
          const output = OUTPUT_OPTIONS.find((option) => option.value === space)?.value;
          if (output) changeNow(developParams(recipe, output));
        }} />
      <div className={p.actions}>
        <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} disabled={disabled || isDefault}
          onClick={() => changeNow(resetParams)}>
          <RotateCcw size={15} aria-hidden="true" />{SECTION_WORDS.reset}
        </button>
      </div>
    </>
  );
}
