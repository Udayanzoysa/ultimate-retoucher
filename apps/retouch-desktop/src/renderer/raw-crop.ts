import type { RawRecipeV2 } from "../shared/raw.ts";

export type CropRect = { left: number; top: number; right: number; bottom: number };
export type CropPoint = { x: number; y: number };
export const FULL_CROP: CropRect = { left: 0, top: 0, right: 100, bottom: 100 };
const MIN_EDGE = 1;
const RATIO = [0, 1, 4 / 3, 3 / 2, 16 / 9, 2 / 3];

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function cropRect(geometry: RawRecipeV2["geometry"]): CropRect {
  return { left: geometry?.left ?? 0, top: geometry?.top ?? 0,
    right: 100 - (geometry?.right ?? 0), bottom: 100 - (geometry?.bottom ?? 0) };
}

export function cropTrims(rect: CropRect) {
  const left = clamp(Math.round(rect.left), 0, 99);
  const top = clamp(Math.round(rect.top), 0, 99);
  const right = 100 - clamp(Math.round(rect.right), left + MIN_EDGE, 100);
  const bottom = 100 - clamp(Math.round(rect.bottom), top + MIN_EDGE, 100);
  return { left, top, right, bottom };
}

export function lockCrop(rect: CropRect, aspect: number, imageRatio: number): CropRect {
  const ratio = (RATIO[aspect] ?? 0) / imageRatio;
  if (!ratio) return rect;
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  const insetX = Math.max(0, (width - height * ratio) / 2);
  const insetY = Math.max(0, (height - width / ratio) / 2);
  return { left: rect.left + insetX, right: rect.right - insetX, top: rect.top + insetY, bottom: rect.bottom - insetY };
}

export function drawCrop(start: CropPoint, end: CropPoint): CropRect {
  const left = clamp(Math.min(start.x, end.x), 0, 99);
  const top = clamp(Math.min(start.y, end.y), 0, 99);
  return { left, top, right: clamp(Math.max(start.x, end.x), left + MIN_EDGE, 100),
    bottom: clamp(Math.max(start.y, end.y), top + MIN_EDGE, 100) };
}

export function moveCrop(rect: CropRect, x: number, y: number): CropRect {
  const dx = clamp(x, -rect.left, 100 - rect.right);
  const dy = clamp(y, -rect.top, 100 - rect.bottom);
  return { left: rect.left + dx, right: rect.right + dx, top: rect.top + dy, bottom: rect.bottom + dy };
}
