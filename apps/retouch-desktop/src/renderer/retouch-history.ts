/**
 * Undo and Redo of the retouch tools (spec §6): every change of a photo's settings (`T`) is a step, kept in memory for the
 * open session only. Free of React and of the bridge: the window applies a step's `before` or `after` itself.
 */
import type { PhotoView } from "../shared/contract.ts";
import { TOOL_ORDER, type RetouchSettings } from "../shared/retouch.ts";

/**
 * One change of one photo's settings. `key` names the control a run of quick changes belongs to (`heal.amount`), so
 * arrow presses merge into one step; null for a change that never merges (a switch, a reset). `at` is in milliseconds.
 */
export type Step<T = RetouchSettings> = { photoId: string; before: T; after: T; key: string | null; at: number };
/** `done` and `undone` are stacks: the last step of each is the next to undo or redo. */
export type History<T = RetouchSettings> = { done: Step<T>[]; undone: Step<T>[] };

export const EMPTY_HISTORY: History<never> = { done: [], undone: [] };
/** Changes of the same control closer together than this are one step. */
export const MERGE_MS = 600;

/**
 * The history with `s` added. A step with the same non-null `key` and photo as the last done step, at most 600 ms
 * after it, merges into it: the first `before`, the newest `after` and time. Pushing clears what could be redone.
 */
export function push<T>(h: History<T>, s: Step<T>): History<T> {
  const last = h.done.at(-1);
  const merges = last !== undefined && s.key !== null && last.key === s.key && last.photoId === s.photoId
    && s.at >= last.at && s.at - last.at <= MERGE_MS;
  if (merges) return { done: [...h.done.slice(0, -1), { ...s, before: last.before }], undone: [] };
  return { done: [...h.done, s], undone: [] };
}

/** The history without any step of these photos: their settings were replaced from outside it, so its steps no longer fit. */
export function forget<T>(h: History<T>, photoIds: readonly string[]): History<T> {
  const gone = new Set(photoIds);
  const keep = (steps: Step<T>[]) => steps.filter((step) => !gone.has(step.photoId));
  return { done: keep(h.done), undone: keep(h.undone) };
}

/** Equal as values: lists item by item (the hand spots and the marks are lists of lists of numbers). */
function sameValue(x: unknown, y: unknown): boolean {
  if (Array.isArray(x) || Array.isArray(y)) {
    return Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((item, i) => sameValue(item, y[i]));
  }
  return x === y;
}

/** True when both settings have the same value for every control of every tool: a change to them would be no step. */
export function sameSettings(a: RetouchSettings, b: RetouchSettings): boolean {
  return TOOL_ORDER.every((tool) => {
    const x: Record<string, unknown> = a[tool];
    const y: Record<string, unknown> = b[tool];
    const keys = Object.keys(x);
    return keys.length === Object.keys(y).length && keys.every((key) => sameValue(x[key], y[key]));
  });
}

/** Takes back the last done step: apply its `before`. `step` is null when there is nothing to undo. */
export function undo<T>(h: History<T>): { history: History<T>; step: Step<T> | null } {
  const step = h.done.at(-1);
  if (!step) return { history: h, step: null };
  return { history: { done: h.done.slice(0, -1), undone: [...h.undone, step] }, step };
}

/** Does again the last undone step: apply its `after`. `step` is null when there is nothing to redo. */
export function redo<T>(h: History<T>): { history: History<T>; step: Step<T> | null } {
  const step = h.undone.at(-1);
  if (!step) return { history: h, step: null };
  return { history: { done: [...h.done, step], undone: h.undone.slice(0, -1) }, step };
}

/** What the window shows when Undo or Redo is pressed. `rawBusy`: Camera RAW is being opened, applied or left. */
export type Shown = { photos: readonly Pick<PhotoView, "id" | "rawWorkspace">[]; openId: string | null; rawBusy: boolean };

/**
 * What Undo or Redo does now: the photo to open first (null: none), the step to apply (null: none) and the history after
 * it. Camera RAW shows none of the tools, so a step there would change a photo out of sight: with the open photo in Camera
 * RAW nothing happens, and a photo that is in Camera RAW itself is only opened. The step stays for when it is back in Retoucher.
 */
export function undoOrRedo<T>(h: History<T>, way: "undo" | "redo", { photos, openId, rawBusy }: Shown): { open: string | null; history: History<T>; step: Step<T> | null } {
  const { history, step } = (way === "undo" ? undo : redo)(h);
  const inRaw = (id: string | null) => photos.find((photo) => photo.id === id)?.rawWorkspace?.editing === true;
  if (!step || rawBusy || inRaw(openId)) return { open: null, history: h, step: null };
  if (!photos.some((photo) => photo.id === step.photoId)) return { open: null, history, step: null }; // the step goes with its photo
  const open = step.photoId === openId ? null : step.photoId;
  return inRaw(step.photoId) ? { open, history: h, step: null } : { open, history, step };
}
