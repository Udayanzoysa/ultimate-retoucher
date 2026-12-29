/**
 * Hand spots and Fabric marks: turning clicks into photo fractions, adding and removing circles (spec §6). Pure.
 * Circles are `[x, y, r]`: x and y are 0..1 of the screen copy's width − 1 and height − 1, r a fraction of its shorter side.
 */
import { FABRIC_MARKS, HAND_LARGEST, HAND_SPOTS, MARK_LARGEST, MARK_SMALLEST, type Circle } from "../shared/retouch.ts";

/** Which hand mode is on. At most one; null when none is. */
export type HandMode = null | "heal" | "brush" | "erase" | "fabric";

export { FABRIC_MARKS, HAND_SPOTS };

/** Hand spot radius: 2 photo pixels at least, 4% of the shorter side at most; at first 0.6% of it (spec §6). */
export const SPOT_START = 0.006;
export const SPOT_SMALLEST_PX = 2;
export const SPOT_LARGEST = 0.04;
/** Mark radius: from 0.2% to 5% of the shorter side; at first 1%. */
export const MARK_START = 0.01;

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** A screen-copy pixel position as photo fractions, clamped to 0..1. The last pixel is exactly 1. */
export function toFraction(px: number, py: number, width: number, height: number): [number, number] {
  return [clamp01(width > 1 ? px / (width - 1) : 0), clamp01(height > 1 ? py / (height - 1) : 0)];
}

/** The list with `c` added, or null at `limit`. The list is never changed. */
export function addCircle(list: Circle[], c: Circle, limit: number): Circle[] | null {
  return list.length >= limit ? null : [...list, c];
}

/**
 * The list without the circle that contains the point (x, y, as fractions) and whose centre is nearest, measured in
 * screen-copy pixels with the radius times the shorter side. Null when no circle contains it.
 */
export function removeNearest(list: Circle[], x: number, y: number, width: number, height: number): Circle[] | null {
  const short = Math.min(width, height);
  const px = x * (width - 1), py = y * (height - 1);
  let best = -1, bestDistance = Infinity;
  list.forEach(([cx, cy, r], index) => {
    const distance = Math.hypot(cx * (width - 1) - px, cy * (height - 1) - py);
    if (distance <= r * short && distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best < 0 ? null : list.filter((_, index) => index !== best);
}

/** A hand spot's radius (fraction) from a size in photo pixels: within 2 px and 4% of the shorter side, never above 0.05. */
export function spotRadius(px: number, photoWidth: number, photoHeight: number): number {
  const short = Math.max(1, Math.min(photoWidth, photoHeight));
  const high = Math.min(SPOT_LARGEST * short, HAND_LARGEST * short);
  const size = Math.min(Math.max(Number.isFinite(px) ? px : 0, SPOT_SMALLEST_PX), high);
  return Math.min(HAND_LARGEST, round5(size / short));
}

/** A mark's radius (fraction) from a size in photo pixels: from 0.2% to 5% of the shorter side. */
export function markRadius(px: number, photoWidth: number, photoHeight: number): number {
  const short = Math.max(1, Math.min(photoWidth, photoHeight));
  const r = round5((Number.isFinite(px) ? px : 0) / short);
  return Math.min(MARK_LARGEST, Math.max(MARK_SMALLEST, r));
}

/** The hand modes' sizes. Spot and mark sizes are radii in photo pixels (null: the starting size for this photo); the brush's is its diameter in screen pixels. */
export type HandSizes = { spot: number | null; brush: number; softness: number; mark: number | null };
export const START_SIZES: HandSizes = { spot: null, brush: 60, softness: 50, mark: null };
export const BRUSH_SMALLEST = 2;
export const BRUSH_LARGEST = 400;

const shorter = (w: number, h: number) => Math.max(1, Math.min(w, h));
/** The slider's range for a hand spot's radius in photo pixels, and its start. */
export function spotRange(w: number, h: number): { min: number; max: number; start: number } {
  const short = shorter(w, h);
  const max = Math.max(SPOT_SMALLEST_PX, Math.floor(SPOT_LARGEST * short));
  return { min: SPOT_SMALLEST_PX, max, start: Math.min(max, Math.max(SPOT_SMALLEST_PX, Math.round(SPOT_START * short))) };
}
/** The slider's range for a mark's radius in photo pixels, and its start. */
export function markRange(w: number, h: number): { min: number; max: number; start: number } {
  const short = shorter(w, h);
  const min = Math.max(1, Math.ceil(MARK_SMALLEST * short));
  const max = Math.max(min, Math.floor(MARK_LARGEST * short));
  return { min, max, start: Math.min(max, Math.max(min, Math.round(MARK_START * short))) };
}
/** `[` and `]`: the size 15% smaller or larger, by at least one, within `min..max`. */
export function scaleSize(size: number, way: "smaller" | "larger", min: number, max: number): number {
  const scaled = way === "larger" ? size * 1.15 : size / 1.15;
  const next = way === "larger" ? Math.max(Math.round(scaled), size + 1) : Math.min(Math.round(scaled), size - 1);
  return Math.min(max, Math.max(min, next));
}
