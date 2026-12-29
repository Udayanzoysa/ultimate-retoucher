import { pixelBox, type Box, type EyeEntry, type Size } from "./eyes.ts";

/**
 * One zoom-and-pan state for the live preview. `scale` is CSS px per photo px;
 * (x, y) is the photo pixel at a pane's top-left corner (fractional, negative
 * when the photo is narrower than the pane). Photo px are the bundle's `photo`
 * when present, else the preview's pixels. Pure: no DOM.
 */
export type ViewState = { scale: number; x: number; y: number };
export type Point = { x: number; y: number };

export const MAX_SCALE = 8;
export const EYES_MARGIN = 0.08;
export const STACK_UNDER = 600;

export function fitScale(photo: Size, pane: Size): number {
  return Math.min(pane.width / photo.width, pane.height / photo.height);
}

function centred(length: number, paneLength: number, scale: number): number {
  return (length - paneLength / scale) / 2;
}

export function fitView(photo: Size, pane: Size): ViewState {
  const scale = fitScale(photo, pane);
  return {
    scale,
    x: centred(photo.width, pane.width, scale),
    y: centred(photo.height, pane.height, scale),
  };
}

function clampAxis(value: number, length: number, paneLength: number, scale: number): number {
  if (length * scale <= paneLength) return centred(length, paneLength, scale);
  return Math.min(Math.max(value, 0), length - paneLength / scale);
}

export function clampView(view: ViewState, photo: Size, pane: Size): ViewState {
  const scale = Math.min(Math.max(view.scale, fitScale(photo, pane)), MAX_SCALE);
  return {
    scale,
    x: clampAxis(view.x, photo.width, pane.width, scale),
    y: clampAxis(view.y, photo.height, pane.height, scale),
  };
}

export function photoPoint(view: ViewState, at: Point): Point {
  return { x: view.x + at.x / view.scale, y: view.y + at.y / view.scale };
}

export function zoomAt(view: ViewState, factor: number, at: Point, photo: Size, pane: Size): ViewState {
  const fixed = photoPoint(view, at);
  const scale = view.scale * factor;
  return clampView({ scale, x: fixed.x - at.x / scale, y: fixed.y - at.y / scale }, photo, pane);
}

export function panBy(view: ViewState, dx: number, dy: number, photo: Size, pane: Size): ViewState {
  return clampView({ scale: view.scale, x: view.x - dx / view.scale, y: view.y - dy / view.scale }, photo, pane);
}

/**
 * Frames the eyes of the lowest face present: the union of their pixel boxes,
 * grown by EYES_MARGIN / 2 of its own size on each side, never past 1:1, then
 * clamped so the view stays over the photo. Null when there are no eyes.
 */
export function eyesViewport(eyes: EyeEntry[], pane: Size, photo: Size): ViewState | null {
  if (eyes.length === 0) return null;
  const face = Math.min(...eyes.map((eye) => eye.face));
  const boxes = eyes.filter((eye) => eye.face === face).map((eye) => pixelBox(eye.box, photo));
  const x0 = Math.min(...boxes.map((b) => b.x0));
  const y0 = Math.min(...boxes.map((b) => b.y0));
  const x1 = Math.max(...boxes.map((b) => b.x1));
  const y1 = Math.max(...boxes.map((b) => b.y1));
  const width = x1 - x0;
  const height = y1 - y0;
  const W = width + 2 * (EYES_MARGIN / 2) * width;
  const H = height + 2 * (EYES_MARGIN / 2) * height;
  const scale = Math.min(pane.width / W, pane.height / H, 1);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return clampView({ scale, x: cx - pane.width / (2 * scale), y: cy - pane.height / (2 * scale) }, photo, pane);
}

export function zoomToEyesState(ready: boolean, eyeTool: boolean, eyes: EyeEntry[]): { enabled: boolean; reason: string | null } {
  if (!ready) return { enabled: false, reason: "Preparing preview…" };
  if (!eyeTool) return { enabled: false, reason: "Zoom to eyes works with the eye tools." };
  if (eyes.length === 0) return { enabled: false, reason: "No eyes found in this photo." };
  return { enabled: true, reason: null };
}

/** Device px of a photo box in a pane. */
export function deviceRect(
  view: ViewState,
  dpr: number,
  box: Box,
): { x: number; y: number; width: number; height: number } {
  const k = view.scale * dpr;
  return {
    x: (box.x0 - view.x) * k,
    y: (box.y0 - view.y) * k,
    width: (box.x1 - box.x0) * k,
    height: (box.y1 - box.y0) * k,
  };
}

export function paneLayout(stageWidth: number): "row" | "column" {
  return stageWidth < STACK_UNDER ? "column" : "row";
}

export type KeyAction = "in" | "out" | "fit" | "actual" | "left" | "right" | "up" | "down";

const KEYS: Record<string, KeyAction> = {
  "+": "in",
  "=": "in",
  "-": "out",
  "0": "fit",
  "1": "actual",
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

export function keyAction(key: string): KeyAction | null {
  return Object.prototype.hasOwnProperty.call(KEYS, key) ? KEYS[key] : null;
}
