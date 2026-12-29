/** The arrow keys that move inside a set: a row’s, a column’s, or both where the set can be either. */
export type RovingKeys = "horizontal" | "vertical" | "both";

/** What the rule reads of a key event. */
export type KeyPress = { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean };

const forward: Record<RovingKeys, readonly string[]> = { horizontal: ["ArrowRight"], vertical: ["ArrowDown"], both: ["ArrowRight", "ArrowDown"] };
const back: Record<RovingKeys, readonly string[]> = { horizontal: ["ArrowLeft"], vertical: ["ArrowUp"], both: ["ArrowLeft", "ArrowUp"] };

/** The item to focus after a key, or null when the key is not one of this set’s. Wraps at both ends. */
export function rovingTarget(press: KeyPress, index: number, count: number, keys: RovingKeys): number | null {
  // With Alt, Ctrl or Meta held the key is the browser’s (Alt and ArrowLeft go back a page).
  if (count < 1 || press.altKey || press.ctrlKey || press.metaKey) return null;
  if (press.key === "Home") return 0;
  if (press.key === "End") return count - 1;
  // An item that is not in the set has no neighbour: forward starts at the first item, back at the last.
  const inSet = index >= 0 && index < count;
  if (forward[keys].includes(press.key)) return inSet ? (index + 1) % count : 0;
  if (back[keys].includes(press.key)) return inSet ? (index + count - 1) % count : count - 1;
  return null;
}

/** The one Tab stop: the last focused item if it is still there, else the preferred one, else the first. */
export function tabStop(keys: readonly string[], current: string | null, preferred: string | null): string | null {
  if (current !== null && keys.includes(current)) return current;
  if (preferred !== null && keys.includes(preferred)) return preferred;
  return keys[0] ?? null;
}
