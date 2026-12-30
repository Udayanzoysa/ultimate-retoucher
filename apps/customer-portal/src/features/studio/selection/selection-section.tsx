"use client";

import { LoaderCircle, RotateCcw, Sparkles, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Switch } from "../controls/choice-controls";
import { ToolSlider } from "../controls/tool-slider";
import { waitingPress } from "../controls/waiting-press";
import { cloudGate, type Capabilities, type EngineId } from "../engine/capabilities";
import { engineChoice } from "../engine/engine-choice";
import { modeOptions } from "../engine/mode-options";
import p from "../panel/panel.module.css";
import { atDefaults, hiddenToolNotes, onCountLine, railTools, resetTool, shownTool, toolsOn } from "../rail/rail-state";
import { Tip } from "../rail/tip";
import styles from "../studio.module.css";
import { selectionRequest, setEngine, setValue, toggleTool, withNewTools, type Draft, type Selection, type SelectionMode } from "./draft";
import { HeldChoice } from "./held-choice";
import s from "./selection.module.css";

const engines: EngineId[] = ["local", "retouch4me"];

/** Closes the open tool’s settings; it stands at the end of the panel’s title. */
export function ToolClose({ name, onClose }: { name: string; onClose: () => void }) {
  return (
    <Tip text="Close" place="belowEnd">
      <button type="button" className={s.close} aria-label={`Close ${name} settings`} onClick={onClose}><X size={16} aria-hidden="true" /></button>
    </Tip>
  );
}

/**
 * Several tools in one job. On top, one thing: the settings of the tool opened in the rail, or the overview. Below it,
 * always: which tools are on, Standard or Premium, and the way to the price. Opening a tool does not switch it on, and
 * its sliders can be set while it is off. It knows of no photo.
 */
export function SelectionSection({
  mode = "photo", capabilities, failed, onRetry, draft: made, onChange, disabled, rawPhoto = false, note, blocked, pricing, problem, onReview,
  openTool, onOpenTool, keepResult = false, children,
}: {
  /** `batch`: the tools are for many photos, with no photo on the page. */
  mode?: SelectionMode;
  capabilities: Capabilities | undefined;
  /** The capabilities answer couldn’t load. */
  failed: boolean;
  onRetry: () => void;
  /** null until the capabilities are known. */
  draft: Draft | null;
  onChange: (draft: Draft) => void;
  disabled: boolean;
  rawPhoto?: boolean;
  /** What is edited, when that is not what is on screen. */
  note?: string;
  /** Why nothing can start yet, said beside the button. */
  blocked?: string;
  pricing: boolean;
  problem?: string;
  onReview: (selection: Selection) => void;
  /** The tool whose settings are asked for. One the chosen processing mode cannot run is not shown: the overview is. */
  openTool: string | null;
  onOpenTool: (id: string | null) => void;
  /** The children say something that must not be missed: with a tool open they stand first in the part below its settings. */
  keepResult?: boolean;
  /** How the job on screen ended or stands; shown in the overview, and with a tool open only by `keepResult`. */
  children?: ReactNode;
}) {
  const top = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  // The tool whose chip was pressed: its settings take the focus once they are on screen.
  const awaited = useRef<string | null>(null);
  useEffect(() => {
    if (awaited.current === null || awaited.current !== openTool) return;
    awaited.current = null;
    top.current?.focus();
  }, [openTool]);

  if (!capabilities || !made) {
    return (
      <>
        {children}
        {failed ? <p role="alert" className={styles.toolMessage}>Tools couldn’t load. <button type="button" onClick={onRetry}>Retry</button></p>
          : <p role="status" className={styles.toolMessage}>Loading tools…</p>}
      </>
    );
  }
  const draft = withNewTools(made, capabilities);
  const { provider, cloudAllowed, cloudReason } = engineChoice({
    providers: engines, chosen: draft.engine, rawPhoto, cloud: cloudGate(capabilities, failed),
  });
  // A job read back may name an engine this account can't use now: it stays shown as chosen, and nothing starts on it.
  const engineOpen = provider === draft.engine;
  const selection = selectionRequest(draft, capabilities);
  const openId = shownTool(openTool, railTools(capabilities, draft, mode));
  const tool = capabilities.tools.find((entry) => entry.id === openId);
  const entry = tool && draft.tools[tool.id];
  const controls = tool ? tool.engines[draft.engine].controls : [];
  const untouched = !tool || atDefaults(draft, tool);
  const chips = toolsOn(capabilities, draft, mode);

  function showSettings(id: string) {
    if (id === openId) {
      top.current?.focus();
      return;
    }
    awaited.current = id;
    onOpenTool(id);
  }

  return (
    <>
      {tool && entry ? (
        <div key={tool.id} ref={top} className={s.top} role="group" aria-label={`${tool.name} settings`} tabIndex={-1}>
          <Switch label={`Apply ${tool.name}`} checked={entry.on} disabled={disabled} onChange={() => onChange(toggleTool(draft, tool.id))} />
          {controls.map((control) => (
            <ToolSlider key={control.key} label={control.label} min={control.min} max={control.max} fallback={control.default}
              value={entry.values[control.key] ?? control.default} disabled={disabled}
              onChange={(value) => onChange(setValue(draft, tool.id, control.key, value))} />
          ))}
          {controls.length === 0 ? <p className={p.description}>No settings. Switch it on to apply it.</p> : (
            <div className={p.actions}>
              {/* At the defaults it is only marked disabled, so it keeps the focus after it is pressed. */}
              <button type="button" className={`${styles.secondaryButton} ${styles.smallButton} ${styles.keepsFocus}`}
                aria-label={`Reset ${tool.name}`} disabled={disabled} aria-disabled={untouched || undefined}
                onClick={() => { if (!untouched) onChange(resetTool(draft, tool)); }}>
                <RotateCcw aria-hidden="true" size={14} /> Reset
              </button>
            </div>
          )}
        </div>
      ) : (
        <div ref={top} className={s.top}>
          {children}
          <p className={p.description}>Choose a tool to open its settings.</p>
          {hiddenToolNotes(capabilities, draft, mode).map((line) => <p key={line} className={p.description}>{line}</p>)}
        </div>
      )}
      <div ref={foot} className={s.foot}>
        {tool && keepResult && children}
        <p className={s.onLine} role="status">{onCountLine(chips.length)}</p>
        {chips.length > 0 && <ul className={s.onList} aria-label="Tools on">
          {chips.map((chip) => (
            <li key={chip.id}>
              <button type="button" className={s.chip} aria-current={chip.id === openId ? "true" : undefined}
                aria-label={chip.label === null ? `${chip.name} settings` : `${chip.name} settings, ${chip.label} ${chip.amount}`}
                onClick={() => showSettings(chip.id)}>
                <span className={s.dot} aria-hidden="true" />{chip.name}{chip.amount !== null && <span className={s.amount}>{chip.amount}</span>}
              </button>
            </li>
          ))}
        </ul>}
        {/* What is chosen here is for the next edit; how the edit on screen was processed is said with its result. */}
        <HeldChoice view={openId} top={top} foot={foot} label={children ? "Processing for the next edit" : "Processing"}
          value={draft.engine} disabled={disabled} options={modeOptions({ capabilities, cloudAllowed, cloudReason })}
          onChange={(engine) => onChange(setEngine(draft, capabilities, engine))} />
        <p className={p.description}>No live preview for several tools together: you get the finished {mode === "batch" ? "photos" : "photo"}.</p>
        {note && <p className={p.description}>{note}</p>}
        {blocked && <p className={styles.toolMessage}>{blocked}</p>}
        {problem && <p role="alert" className={styles.warning}>{problem}</p>}
        <div className={p.actions}>
          <button type="button" className={`${styles.primaryButton} ${styles.keepsFocus}`}
            disabled={(disabled && !pricing) || Boolean(blocked) || !engineOpen || !selection}
            {...waitingPress(pricing, () => { if (selection) onReview(selection); })}>
            {pricing ? <LoaderCircle size={17} aria-hidden="true" /> : <Sparkles size={17} aria-hidden="true" />}
            {pricing ? "Checking the price…" : "Review and start"}
          </button>
        </div>
      </div>
    </>
  );
}
