/**
 * For a button whose press asks for something and, with the answer, opens a window. While it waits it is only marked
 * disabled: a disabled button loses the focus, and the window could not give it back when it closes. A press can come
 * before the button is drawn as waiting, so `press` itself asks nothing while an answer is awaited (awaited.ts).
 */
export function waitingPress(waiting: boolean, press: () => void) {
  return {
    "aria-disabled": waiting || undefined,
    onClick(event: { currentTarget: { focus(options: FocusOptions): void } }) {
      if (waiting) return;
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
