"use client";

import { ChevronDown, LoaderCircle, Sparkles } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Checkbox } from "../controls/choice-controls";
import { ToolSlider } from "../controls/tool-slider";
import { cloudGate, type Capabilities, type EngineId, type ToolInfo } from "../engine/capabilities";
import { engineChoice } from "../engine/engine-choice";
import { modeOptions } from "../engine/mode-options";
import { ProcessingChoice } from "../engine/processing-choice";
import p from "../panel/panel.module.css";
import styles from "../studio.module.css";
import { selectionRequest, setEngine, setValue, toggleTool, toolOffer, withNewTools, type Draft, type Selection, type SelectionMode } from "./draft";
import s from "./selection.module.css";
import { engineLine } from "./selection-words";

const engines: EngineId[] = ["local", "retouch4me"];

function ToolRow({ mode, tool, draft, disabled, onChange }: {
  mode: SelectionMode; tool: ToolInfo; draft: Draft; disabled: boolean; onChange: (draft: Draft) => void;
}) {
  const reasonId = useId();
  const settingsId = useId();
  // A ticked tool is one compact row with its main amount; its sliders open under it, as in the desktop app.
  const [open, setOpen] = useState(false);
  const { available, reason } = toolOffer(tool, draft.engine, mode);
  const entry = draft.tools[tool.id];
  const on = available && Boolean(entry?.on);
  const controls = tool.engines[draft.engine].controls;
  const main = controls[0];
  return (
    <li className={s.tool}>
      <div className={s.toolHead}>
        <Checkbox label={tool.name} checked={on} disabled={disabled || !available} {...(reason ? { describedBy: reasonId } : {})}
          onChange={() => onChange(toggleTool(draft, tool.id))} />
        {on && main && <button type="button" className={s.toolMore} aria-expanded={open} aria-controls={settingsId}
          aria-label={`${tool.name} settings, ${main.label} ${entry.values[main.key] ?? main.default}`} onClick={() => setOpen(!open)}>
          <span aria-hidden="true">{entry.values[main.key] ?? main.default}</span><ChevronDown size={15} aria-hidden="true" />
        </button>}
      </div>
      {reason && <p id={reasonId} className={s.reason}>{reason}</p>}
      {on && open && <div id={settingsId} className={s.sliders} role="group" aria-label={`${tool.name} settings`}>
        {controls.map((control) => (
          <ToolSlider key={control.key} label={control.label} min={control.min} max={control.max} fallback={control.default}
            value={entry.values[control.key] ?? control.default} disabled={disabled}
            onChange={(value) => onChange(setValue(draft, tool.id, control.key, value))} />
        ))}
      </div>}
    </li>
  );
}

/** Several tools in one job: Standard or Premium, a tick for each tool with its sliders, and the way to the price. It knows of no photo. */
export function SelectionSection({
  mode = "photo", capabilities, failed, onRetry, draft: made, onChange, disabled, rawPhoto = false, note, blocked, pricing, problem, onReview, children,
}: {
  /** `batch`: the ticks are for many photos, with no photo on the page. */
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
  /** How the job on screen ended or stands. */
  children?: ReactNode;
}) {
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

  return (
    <>
      {children}
      {/* What is chosen here is for the next edit; how the edit on screen was processed is said with its result. */}
      <ProcessingChoice label={children ? "Processing for the next edit" : "Processing"} value={draft.engine} disabled={disabled}
        options={modeOptions({ capabilities, cloudAllowed, cloudReason })}
        onChange={(engine) => onChange(setEngine(draft, capabilities, engine))} />
      {draft.engine === "retouch4me" && <p className={s.disclosure}>{engineLine("retouch4me")}</p>}
      <ul className={s.tools} aria-label="Tools">
        {capabilities.tools.map((tool) => <ToolRow key={tool.id} mode={mode} tool={tool} draft={draft} disabled={disabled} onChange={onChange} />)}
      </ul>
      <p className={p.description}>No live preview for several tools together: you get the finished {mode === "batch" ? "photos" : "photo"}.</p>
      {note && <p className={p.description}>{note}</p>}
      {blocked && <p className={styles.toolMessage}>{blocked}</p>}
      {problem && <p role="alert" className={styles.warning}>{problem}</p>}
      <div className={p.actions}>
        <button type="button" className={styles.primaryButton} disabled={disabled || Boolean(blocked) || !engineOpen || !selection}
          onClick={() => { if (selection) onReview(selection); }}>
          {pricing ? <LoaderCircle size={17} aria-hidden="true" /> : <Sparkles size={17} aria-hidden="true" />}
          {pricing ? "Checking the price…" : "Review and start"}
        </button>
      </div>
    </>
  );
}
