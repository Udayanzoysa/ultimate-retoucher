import type { ReactNode } from "react";
import { SHOW_CHANGES_KEY } from "./hand-input.ts";

/**
 * The thin bar above the photos: `children` on the left (the view controls), and on the right the buttons that hide the
 * info panel and, in the photo view (`onStrip` given), the photo strip.
 */
/** A mouse click on a bar button must not take the focus, or the arrow keys stop moving between photos. */
const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();

export function ViewBar({ panelHidden, onPanel, stripHidden, onStrip, children }: {
  panelHidden: boolean;
  onPanel: () => void;
  stripHidden?: boolean;
  onStrip?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="view-bar" role="toolbar" aria-label="View">
      <div className="view-bar-start">{children}</div>
      <div className="view-bar-end">
        <button type="button" className="button button-quiet button-small" onMouseDown={keepFocus} onClick={onPanel}>{panelHidden ? "Show panel" : "Hide panel"}</button>
        {onStrip && (
          <button type="button" className="button button-quiet button-small" onMouseDown={keepFocus} onClick={onStrip}>{stripHidden ? "Show strip" : "Hide strip"}</button>
        )}
      </div>
    </div>
  );
}

/**
 * Show changes, beside Result or Original (spec §6): a toggle that tints where the open tool (every tool when none is open)
 * changes the photo. Its shortcut is in the tooltip.
 */
export function ShowChangesToggle({ on, disabled, onToggle }: { on: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="button button-quiet button-small show-changes" aria-pressed={on} disabled={disabled}
      title={`Show changes (${SHOW_CHANGES_KEY})`} aria-keyshortcuts={SHOW_CHANGES_KEY} onMouseDown={keepFocus} onClick={onToggle}>
      Show changes
    </button>
  );
}
