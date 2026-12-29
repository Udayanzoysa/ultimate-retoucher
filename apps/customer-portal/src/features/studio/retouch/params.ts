/**
 * Slider values (whole numbers 0..100) for every key the tool shows: the saved ones, if any, over the bundle's defaults.
 * Keys missing from both start at 0.
 */
export function initialSliders(
  keys: readonly string[], defaults: Record<string, number>, saved: Record<string, number> = {},
): Record<string, number> {
  return Object.fromEntries(keys.map((key) => [key, saved[key] ?? defaults[key] ?? 0]));
}

/** Job `params` for Apply: only the sliders that differ from the bundle defaults (a missing default counts as 0). */
export function changedSliders(sliders: Record<string, number>, defaults: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(sliders).filter(([key, value]) => value !== (defaults[key] ?? 0)));
}
