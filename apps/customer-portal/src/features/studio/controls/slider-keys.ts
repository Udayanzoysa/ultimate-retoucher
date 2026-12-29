export type SliderKeyEvent = { key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean };

/** How far each key moves the slider. Shift makes the arrows move by 10. */
const KEY_STEPS: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 };

/** The value a key press gives, or null when the key is not the slider's (or a modifier is held). */
export function keyedValue(event: SliderKeyEvent, value: number, min: number, max: number): number | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  let next: number;
  if (event.key === "Home") next = min;
  else if (event.key === "End") next = max;
  else if (Object.hasOwn(KEY_STEPS, event.key)) {
    const step = KEY_STEPS[event.key]!;
    next = value + (event.shiftKey && Math.abs(step) === 1 ? step * 10 : step);
  } else return null;
  return Math.min(max, Math.max(min, next));
}

/** The value a double-click gives: the starting value, or null when disabled or already there. */
export function resetValue(value: number, fallback: number, disabled: boolean): number | null {
  return disabled || value === fallback ? null : fallback;
}
