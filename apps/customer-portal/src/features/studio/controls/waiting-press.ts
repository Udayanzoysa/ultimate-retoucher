/**
 * For a button whose press asks for something and, with the answer, opens a window. While it waits it is only marked
 * disabled: a disabled button loses the focus, and the window could not give it back when it closes.
 */
export function waitingPress(waiting: boolean, press: () => void) {
  return {
    "aria-disabled": waiting || undefined,
    // The second click of a double click can come before the button is drawn as waiting.
    onClick(event: { detail: number; currentTarget: { focus(options: FocusOptions): void } }) {
      if (waiting || event.detail > 1) return;
      // Safari gives a button no focus on a mouse click or a tap, and the window gives it back only where it was.
      event.currentTarget.focus({ preventScroll: true });
      press();
    },
    // Enter held down also presses “Back” in the window; with the focus here again it must not ask once more.
    onKeyDown(event: { key: string; repeat: boolean; preventDefault(): void }) {
      if (event.key === "Enter" && event.repeat) event.preventDefault();
    },
  };
}
