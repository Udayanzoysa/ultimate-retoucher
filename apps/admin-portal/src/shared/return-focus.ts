/** The page's main area, where focus lands when the button that opened a dialog is gone. */
export const MAIN_CONTENT_ID = "main-content";

type Focus = { activeElement: { id: string } | null; body: { id: string } };

/** Nothing on the page has focus: the control that had it is gone, or focus already fell back to the main area. */
export const focusIsLost = ({ activeElement, body }: Focus): boolean =>
  !activeElement || activeElement === body || activeElement.id === MAIN_CONTENT_ID;

/**
 * Puts focus back where a dialog was opened from. If that button was removed or replaced
 * (Suspend becomes Reactivate, a freed place loses its button), focus goes to the page's
 * main area instead of falling to the top of the document.
 */
export function returnFocus(from: Element | null): void {
  if (from instanceof HTMLElement && from.isConnected) {
    from.focus();
    return;
  }
  document.getElementById(MAIN_CONTENT_ID)?.focus();
}
