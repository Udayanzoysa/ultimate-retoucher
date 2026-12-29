import type { SyntheticEvent } from "react";

function ZoomInIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function ZoomOutIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path d="M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** A mouse click on a zoom button must not take the focus, or the arrow keys stop moving between photos. */
const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();
/** A press here is not the stage's: it must not pan, paint or add a spot, and a double-click must not switch the zoom. */
const keepFromStage = (event: SyntheticEvent) => event.stopPropagation();

/** Fit, Zoom out, Zoom in and the zoom, in the bottom right corner of the open photo's stage. */
export function ZoomControls({ fits, text, canFit, canOut, canIn, onFit, onOut, onIn }: {
  /** The zoom is Fit. */
  fits: boolean;
  text: string;
  canFit: boolean;
  canOut: boolean;
  canIn: boolean;
  onFit: () => void;
  onOut: () => void;
  onIn: () => void;
}) {
  return (
    <div className="zoom-group" role="group" aria-label="Zoom" onMouseDown={keepFocus} onPointerDown={keepFromStage} onDoubleClick={keepFromStage}>
      <button type="button" className="button button-quiet button-small" aria-pressed={fits} disabled={!canFit} onClick={onFit}>Fit</button>
      <button type="button" className="button button-quiet button-small button-icon" aria-label="Zoom out" disabled={!canOut} onClick={onOut}><ZoomOutIcon /></button>
      <button type="button" className="button button-quiet button-small button-icon" aria-label="Zoom in" disabled={!canIn} onClick={onIn}><ZoomInIcon /></button>
      <output className="zoom-text muted">{text}</output>
    </div>
  );
}
