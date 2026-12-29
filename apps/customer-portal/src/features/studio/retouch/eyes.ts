import type { RetouchBundle, RetouchLayer } from "./bundle.ts";

/** Eye entries from the bundle header, the 16 px feather and the CPU eye patch. Pure: safe in tests and workers. */

export type Size = { width: number; height: number };
export type Box = { x0: number; y0: number; x1: number; y1: number };
export type EyeEntry = {
  face: number;
  side: 0 | 1;
  box: [number, number, number, number]; // x, y, w, h as fractions of the photo
  atlas: [number, number, number, number]; // left, top, w, h in atlas pixels
  gate: number;
  openness: number;
  irisCentre: [number, number];
  irisRadius: number;
  ring: [number, number][];
};

/** Feather width in photo pixels. */
export const FEATHER = 16;

function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function quad(value: unknown): [number, number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(isFiniteNumber)) return null;
  return [value[0], value[1], value[2], value[3]];
}

function pair(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(isFiniteNumber)) return null;
  return [value[0], value[1]];
}

function numberOr(value: unknown, fallback: number): number {
  return isFiniteNumber(value) ? value : fallback;
}

/** Keeps the well-formed eye entries of a header value; anything else gives an empty list. */
export function eyesOf(value: unknown): EyeEntry[] {
  if (!Array.isArray(value)) return [];
  const eyes: EyeEntry[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const entry = item as Record<string, unknown>;
    const box = quad(entry.box);
    const atlas = quad(entry.atlas);
    if (!isFiniteNumber(entry.face) || (entry.side !== 0 && entry.side !== 1) || !box || !atlas) continue;
    const ring = Array.isArray(entry.ring)
      ? entry.ring.map(pair).filter((point): point is [number, number] => point !== null)
      : [];
    eyes.push({
      face: entry.face,
      side: entry.side,
      box,
      atlas,
      gate: numberOr(entry.gate, 0),
      openness: numberOr(entry.openness, 0),
      irisCentre: pair(entry.irisCentre) ?? [0, 0],
      irisRadius: numberOr(entry.irisRadius, 0),
      ring,
    });
  }
  return eyes;
}

/** The photo size from a header value: positive integers, or null. */
export function photoSizeOf(value: unknown): Size | null {
  if (typeof value !== "object" || value === null) return null;
  const { width, height } = value as Record<string, unknown>;
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null;
  if ((width as number) <= 0 || (height as number) <= 0) return null;
  return { width: width as number, height: height as number };
}

/** Python's round(): a half goes to the even whole number, as the server's round() does. */
function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction < 0.5) return floor;
  if (fraction > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** The server's pixel_box: the fractional box rounded half to even to the picture and clipped to it. */
export function pixelBox(box: EyeEntry["box"], size: Size): Box {
  const [x, y, w, h] = box;
  return {
    x0: clamp(roundHalfEven(x * size.width), 0, size.width),
    y0: clamp(roundHalfEven(y * size.height), 0, size.height),
    x1: clamp(roundHalfEven((x + w) * size.width), 0, size.width),
    y1: clamp(roundHalfEven((y + h) * size.height), 0, size.height),
  };
}

/** 0 at the box edge, rising to 1 at FEATHER photo pixels inside it. */
export function featherWeight(x: number, y: number, box: Box): number {
  return clamp(Math.min(x - box.x0, box.x1 - x, y - box.y0, box.y1 - y) / FEATHER, 0, 1);
}

function layerOf(bundle: RetouchBundle, name: string): RetouchLayer {
  const layer = bundle.layers.get(name);
  if (!layer || layer.channels !== 3) throw new Error(`Retouch bundle has no 3-channel layer "${name}".`);
  return layer;
}

/**
 * RGBA of one eye's crop, atlas width by height: colour is eyesBase + strength * term clamped to 0..1
 * and rounded half up, alpha is the feather at each pixel centre within the eye box in photo pixels.
 */
export function eyePatch(
  bundle: RetouchBundle,
  eye: EyeEntry,
  term: string | null,
  strength: number,
): { width: number; height: number; data: Uint8ClampedArray } {
  const base = layerOf(bundle, "eyesBase");
  const change = term === null ? null : layerOf(bundle, term);
  const [left, top, width, height] = eye.atlas.map((value) => Math.max(0, Math.round(value)));
  if (left + width > base.width || top + height > base.height) throw new Error("Eye atlas lies outside the eyesBase layer.");
  if (change && (left + width > change.width || top + height > change.height)) {
    throw new Error(`Eye atlas lies outside the "${term}" layer.`);
  }
  const photo = bundle.photo ?? { width: bundle.width, height: bundle.height };
  const box = pixelBox(eye.box, photo);
  const stepX = width > 0 ? (box.x1 - box.x0) / width : 0;
  const stepY = height > 0 ? (box.y1 - box.y0) / height : 0;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let j = 0; j < height; j += 1) {
    const y = box.y0 + (j + 0.5) * stepY;
    for (let i = 0; i < width; i += 1) {
      const x = box.x0 + (i + 0.5) * stepX;
      const source = ((top + j) * base.width + left + i) * 3;
      const changeSource = change ? ((top + j) * change.width + left + i) * 3 : 0;
      const out = (j * width + i) * 4;
      for (let c = 0; c < 3; c += 1) {
        const value = base.data[source + c] + (change ? strength * change.data[changeSource + c] : 0);
        data[out + c] = Math.round((value > 0 ? (value < 1 ? value : 1) : 0) * 255);
      }
      data[out + 3] = Math.round(255 * featherWeight(x, y, box));
    }
  }
  return { width, height, data };
}
