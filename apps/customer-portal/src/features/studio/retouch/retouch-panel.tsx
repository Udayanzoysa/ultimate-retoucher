"use client";

import { ArrowDownToLine, Check, Columns2, Eye, RotateCcw, ScanEye } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { EditingOperation, HealSpot, StudioImage } from "../api";
import { Segmented, Select, Switch } from "../controls/choice-controls";
import { ToolSlider } from "../controls/tool-slider";
import studio from "../studio.module.css";
import { choiceIsOn, choiceValue, panelKeys, viewKey } from "./choices";
import styles from "./retouch-panel.module.css";
import { RetouchStage } from "./retouch-stage";
import { useRetouchPreview, type RetouchPreview } from "./use-retouch-preview";
import type { ViewState } from "./view-state";

/** The elements the workspace owns for the preview's parts: the open section's head, its body and action row, and the view bar. */
export type PreviewSlots = { head: HTMLElement | null; controls: HTMLElement | null; actions: HTMLElement | null; viewBar: HTMLElement | null };

type Props = {
  /** The image being edited and shown while the preview loads: the base edit's output, or the original. */
  image: StudioImage;
  /** The original photo; the layers endpoint is addressed by it. */
  originalId: string;
  /** The completed edit this preview builds on; the layers are analysed from its output. */
  baseJobId?: string;
  operation: EditingOperation;
  /** Fabric marks; the layers are fetched for these spots. */
  spots?: HealSpot[];
  referenceImageId?: string;
  /** Settings to open with instead of the tool's defaults: the ones the mask on this page was saved with. */
  savedParams?: Record<string, number>;
  /** The mask on this page, to download (a tool that saves a mask). */
  maskUrl?: string | null;
  /** Editing is blocked (upload or job in progress). */
  disabled: boolean;
  /** The workspace can submit (balance, reference, not already submitted). */
  canApply: boolean;
  isRetry: boolean;
  status?: string;
  error?: ReactNode;
  /**
   * Non-default sliders while the preview is ready, or null while it is not (Apply unavailable). `moved`: the customer
   * moved a control; without it, these are the settings the preview opens with.
   */
  onParamsChange: (params: Record<string, number> | null, moved?: boolean) => void;
  /** Runs the workspace's existing credit confirmation and job submission with the last reported params. */
  onApply: () => void;
  /** Where the parts that are not drawn on the stage go; a part shows only while its slot exists. */
  slots: PreviewSlots;
  /** Hold to compare was pressed or let go; false again when the preview closes. */
  onComparingChange: (comparing: boolean) => void;
  /** Before and After side by side, under one zoom. */
  compare: boolean;
  /** The zoom and pan, or null for the fit. */
  view: ViewState | null;
  onCompareChange: (compare: boolean) => void;
  onViewChange: (view: ViewState | null) => void;
};

/**
 * Live retouch preview for one image and one local tool. The workspace mounts it with a key of image id, base and
 * operation, so switching any of them remounts it; within one mount, only the latest bundle request is accepted.
 * The photo is drawn in place on the stage; the other parts go into the workspace's slots.
 */
export function RetouchPanel({
  image, originalId, baseJobId, operation, spots, referenceImageId, savedParams, maskUrl, disabled, canApply, isRetry, status, error,
  onParamsChange, onApply, slots, onComparingChange, compare, view, onCompareChange, onViewChange,
}: Props) {
  const preview = useRetouchPreview({
    originalId, baseJobId, operation, spots, referenceImageId, savedParams, disabled, canApply, onParamsChange, onApply,
    compare, view, onViewChange,
  });
  const comparingChange = useRef(onComparingChange);
  useEffect(() => {
    comparingChange.current = onComparingChange;
  });
  useEffect(() => {
    comparingChange.current(preview.comparing);
  }, [preview.comparing]);
  useEffect(() => () => comparingChange.current(false), []);
  if (!preview.tool) return null;

  return (
    <>
      <RetouchStage preview={preview} image={image} operation={operation} onViewChange={onViewChange} />
      {slots.viewBar && createPortal(<>
        <ViewChoice preview={preview} disabled={disabled} />
        <CompareToggle preview={preview} onCompareChange={onCompareChange} />
        <ZoomToEyesButton preview={preview} />
        <CompareButton preview={preview} />
      </>, slots.viewBar)}
      {slots.head && createPortal(<ResetButton preview={preview} operation={operation} disabled={disabled} />, slots.head)}
      {slots.controls && createPortal(<RetouchSettings preview={preview} operation={operation} disabled={disabled} />, slots.controls)}
      {slots.actions && createPortal(<>
        <RetouchStatus preview={preview} status={status} error={error} />
        <DownloadMaskLink preview={preview} maskUrl={maskUrl} />
        <ApplyButton preview={preview} isRetry={isRetry} />
      </>, slots.actions)}
    </>
  );
}

/** Before and After side by side, under one zoom. */
function CompareToggle({ preview, onCompareChange }: { preview: RetouchPreview; onCompareChange: (compare: boolean) => void }) {
  const { ready, compare } = preview;
  return (
    <button type="button" className={`${studio.secondaryButton} ${studio.smallButton} ${styles.compare}`} disabled={!ready}
      aria-pressed={compare} aria-label="Compare before and after" onClick={() => onCompareChange(!compare)}>
      <Columns2 size={15} aria-hidden="true" /> Compare
    </button>
  );
}

function ZoomToEyesButton({ preview }: { preview: RetouchPreview }) {
  const { eyesState, zoomToEyes } = preview;
  return (
    <button type="button" className={`${studio.secondaryButton} ${studio.smallButton}`} disabled={!eyesState.enabled}
      title={eyesState.reason ?? undefined} onClick={zoomToEyes}>
      <ScanEye size={15} aria-hidden="true" /> Zoom to eyes
    </button>
  );
}

function CompareButton({ preview }: { preview: RetouchPreview }) {
  const { ready, comparing, setComparing } = preview;

  function compareKey(event: KeyboardEvent<HTMLButtonElement>, on: boolean) {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    if (!event.repeat) setComparing(on);
  }

  return (
    <button type="button" className={`${studio.secondaryButton} ${studio.smallButton} ${styles.compare}`} disabled={!ready}
      aria-pressed={comparing}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setComparing(true);
      }}
      onPointerUp={() => setComparing(false)}
      onPointerCancel={() => setComparing(false)}
      onLostPointerCapture={() => setComparing(false)}
      onKeyDown={(event) => compareKey(event, true)}
      onKeyUp={(event) => compareKey(event, false)}
      onBlur={() => setComparing(false)}>
      <Eye size={15} aria-hidden="true" /> Hold to compare
    </button>
  );
}

/** A choice of kind "view" (Skin Mask's Overlay / Mask), shown in the view bar. */
function ViewChoice({ preview, disabled }: { preview: RetouchPreview; disabled: boolean }) {
  const { tool, sliders, ready, change } = preview;
  const key = tool && viewKey(tool);
  const choice = key ? tool?.choices?.[key] : undefined;
  if (!tool || !key || !choice) return null;
  const value = sliders[key] ?? 0;
  return (
    <Segmented label={tool.labels[key] ?? key}
      options={[{ value: "0", label: choice.words[0] }, { value: "1", label: choice.words[1] }]}
      value={ready ? (choiceIsOn(value) ? "1" : "0") : null} disabled={!ready || disabled}
      onChange={(option) => change(key, choiceValue(option === "1"))} />
  );
}

function DownloadMaskLink({ preview, maskUrl }: { preview: RetouchPreview; maskUrl?: string | null }) {
  if (!(preview.maskTool && maskUrl)) return null;
  return <a className={studio.secondaryButton} href={maskUrl} download><ArrowDownToLine size={14} aria-hidden="true" /> Download mask</a>;
}

function ResetButton({ preview, operation, disabled }: { preview: RetouchPreview; operation: EditingOperation; disabled: boolean }) {
  const { ready, hasChanges, reset } = preview;
  return (
    <button type="button" className={styles.headReset} aria-label={`Reset ${operation.name}`} title="Reset"
      disabled={!ready || !hasChanges || disabled} onClick={reset}>
      <RotateCcw size={14} aria-hidden="true" />
    </button>
  );
}

function ApplyButton({ preview, isRetry }: { preview: RetouchPreview; isRetry: boolean }) {
  const { applyButton, applyOff, maskTool, apply } = preview;
  return (
    <button ref={applyButton} type="button" className={studio.primaryButton} disabled={applyOff} onClick={apply}>
      <Check size={15} aria-hidden="true" /> {maskTool ? "Save mask" : isRetry ? "Retry apply" : "Apply"}
    </button>
  );
}

function RetouchSettings({ preview, operation, disabled }: { preview: RetouchPreview; operation: EditingOperation; disabled: boolean }) {
  const { tool, sliders, defaults, ready, change } = preview;
  if (!tool) return null;
  const off = !ready || disabled;
  return (
    <div role="group" aria-label={`${operation.name} settings`} className={styles.settings}>
      {panelKeys(tool).map((key) => {
        const value = sliders[key] ?? 0;
        const label = tool.labels[key] ?? key;
        const choice = tool.choices?.[key];
        if (choice?.kind === "switch") return (
          <Switch key={key} label={label} checked={ready && choiceIsOn(value)} disabled={off}
            onChange={(on) => change(key, choiceValue(on))} />
        );
        if (choice?.kind === "select") return (
          <Select key={key} label={label} value={choiceIsOn(value) ? "1" : "0"} disabled={off}
            options={[{ value: "0", label: choice.words[0] }, { value: "1", label: choice.words[1] }]}
            onChange={(option) => change(key, choiceValue(option === "1"))} />
        );
        return (
          <ToolSlider key={key} label={label} min={0} max={100} value={value} fallback={defaults[key] ?? 0}
            valueText={ready ? String(value) : "–"} disabled={off} onChange={(next) => change(key, next)} />
        );
      })}
    </div>
  );
}

function RetouchStatus({ preview, status, error }: { preview: RetouchPreview; status?: string; error?: ReactNode }) {
  const { view } = preview;
  return (
    <>
      {status && <p className={styles.status} role="status">{status}</p>}
      {error && !(view.status === "nothing" && view.message === error) && <p className={styles.error} role="alert">{error}</p>}
    </>
  );
}
