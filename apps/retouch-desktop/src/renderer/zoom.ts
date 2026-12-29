import type { PhotoView } from "../shared/contract.ts";

/**
 * The long edge of the engine's screen copy (`SCREEN_EDGE` in `backend/desktop/ur_engine/ingest.py`). The copy is never
 * enlarged, so a photo under this size has a full-size copy.
 */
export const SCREEN_EDGE = 2560;
/** The steps the zoom buttons and keys go through, between Fit and the largest scale. */
export const ZOOM_STEPS = [0.125, 0.25, 1 / 3, 0.5, 2 / 3, 1];

/** Fit, or a chosen scale. A scale is photo pixels per device pixel, so 1 is true 100%. */
export type Zoom = { mode: "fit" } | { mode: "set"; scale: number };

const EPSILON = 1e-6;

/** The biggest scale the screen copy supports: its pixels at one to one, or less when it is smaller than the photo. */
export function largestScale(width: number, height: number): number {
  return Math.min(1, SCREEN_EDGE / Math.max(width, height));
}

/** The scale that shows the whole photo in a box of CSS pixels, counting device pixels; never above `largestScale`. */
export function fitScale(width: number, height: number, boxWidth: number, boxHeight: number, dpr: number): number {
  return Math.min((boxWidth * dpr) / width, (boxHeight * dpr) / height, largestScale(width, height));
}

/** The smallest step above `scale` that is within `largest`, otherwise `largest`. */
export function zoomIn(scale: number, _fit: number, largest: number): number {
  return ZOOM_STEPS.find((step) => step > scale + EPSILON && step <= largest + EPSILON) ?? largest;
}

/** The largest step below `scale` that is not under `fit`, otherwise `fit`. */
export function zoomOut(scale: number, fit: number, _largest: number): number {
  return [...ZOOM_STEPS].reverse().find((step) => step < scale - EPSILON && step >= fit - EPSILON) ?? fit;
}

/** The scale a zoom means for one photo: Fit, or the chosen scale held between its fit and its largest. */
export function scaleOf(zoom: Zoom, fit: number, largest: number): number {
  return zoom.mode === "fit" ? fit : Math.min(largest, Math.max(fit, zoom.scale));
}

/** "Fit · 17%" in Fit, otherwise "43%". */
export function zoomText(zoom: Zoom, scale: number): string {
  const percent = `${Math.round(scale * 100)}%`;
  return zoom.mode === "fit" ? `Fit · ${percent}` : percent;
}

/** Only a ready photo with a known size can be zoomed. */
export function zoomable(photo: Pick<PhotoView, "status" | "width" | "height">): boolean {
  return photo.status === "ready" && photo.width !== null && photo.height !== null;
}

/** The pan after the scale changes, so the view keeps its centre: the pan grows and shrinks with the photo. */
export function panAfterZoom(pan: { x: number; y: number }, oldScale: number, newScale: number): { x: number; y: number } {
  if (oldScale === 0) return pan;
  const ratio = newScale / oldScale;
  return { x: pan.x * ratio, y: pan.y * ratio };
}

/**
 * Holds the pan (the photo centre's offset from the box centre, CSS px) so the photo keeps covering the box; a smaller
 * axis is 0. `reserve` lets the photo's right and bottom edges come that much further in, clear of controls that lie
 * over the box's bottom right corner; an axis that fits (within half a pixel, as rounding can leave it) gets none.
 */
export function clampPan(
  pan: { x: number; y: number }, shown: { width: number; height: number }, box: { width: number; height: number },
  reserve: { right: number; bottom: number } = { right: 0, bottom: 0 },
): { x: number; y: number } {
  const limit = (size: number, room: number) => Math.max(0, (size - room) / 2);
  const along = (value: number, size: number, room: number, extra: number) => {
    const max = limit(size, room);
    const min = size - room > 0.5 ? -max - extra : -max;
    return max === 0 ? 0 : Math.min(max, Math.max(min, value));
  };
  return { x: along(pan.x, shown.width, box.width, reserve.right), y: along(pan.y, shown.height, box.height, reserve.bottom) };
}
