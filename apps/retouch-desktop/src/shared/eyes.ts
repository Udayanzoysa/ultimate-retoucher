/**
 * The eyes the engine found for Eye Vessels and Eye Brilliance (`facts.eyes` of their prepare reply), as the app keeps
 * them, and the small sums the window does with them. Nothing here may import Electron.
 */

/**
 * One open eye. `box` is the eye's box in fractions of the photo [x, y, w, h]; `ring` the eye's outline (photo
 * fractions); `irisCentre` the iris centre (fractions) and `irisRadius` its radius (a fraction of the photo's width);
 * `gate` how much the eye tools act on it (0..1); `atlas` where its pictures sit in the eye atlases
 * [left, top, width, height], in atlas pixels. `scale` is how much the engine reduced the eye before it analysed it,
 * in (0, 1]: 1 for an eye analysed at full resolution, below 1 for a long eye whose atlas pictures hold its crop
 * reduced by that much (the window then enlarges them linearly).
 */
export type EyeFact = { face: number; side: 0 | 1; box: [number, number, number, number]; ring: [number, number][];
  openness: number; irisCentre: [number, number]; irisRadius: number; gate: number; atlas: [number, number, number, number];
  scale: number };

/** The most eyes a reply lists: two faces, two eyes each. */
export const EYES_MOST = 4;
/** The feather, in photo pixels, over which an eye box's full-resolution atlas mixes into the screen copy. */
export const FEATHER_PX = 16;
export const EYE_WORDS = {
  noEyes: "No open eye found in this photo.",
  notPrepared: "Switch Eye Vessels or Eye Brilliance on first.",
  preparing: "Finding the eyes…",
  unreadable: "The eyes could not be read for this photo.",
} as const;

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const pair = (value: unknown): [number, number] | null =>
  Array.isArray(value) && value.length === 2 && finite(value[0]) && finite(value[1]) ? [value[0], value[1]] : null;

/** One entry copied into new arrays, or null when anything in it is malformed. */
function eyeFact(value: unknown): EyeFact | null {
  if (typeof value !== "object" || value === null) return null;
  const e = value as Record<string, unknown>;
  const { face, side, box, ring, atlas, openness, irisRadius, gate, scale } = e;
  if (!Number.isInteger(face) || (face as number) < 0) return null;
  if (side !== 0 && side !== 1) return null;
  if (!Array.isArray(box) || box.length !== 4 || !box.every(finite)) return null;
  const [x, y, w, h] = box as number[];
  if (x! < 0 || y! < 0 || w! <= 0 || h! <= 0 || x! + w! > 1 + 1e-6 || y! + h! > 1 + 1e-6) return null;
  if (!Array.isArray(atlas) || atlas.length !== 4 || !atlas.every((n) => Number.isInteger(n))) return null;
  const [left, top, width, height] = atlas as number[];
  if (left! < 0 || top! < 0 || width! < 1 || height! < 1) return null;
  if (!Array.isArray(ring)) return null;
  const points: [number, number][] = [];
  for (const point of ring) {
    const p = pair(point);
    if (!p) return null;
    points.push(p);
  }
  if (!finite(openness) || !finite(irisRadius) || !finite(gate)) return null;
  if (!finite(scale) || !(scale > 0) || scale > 1) return null;
  const irisCentre = pair(e.irisCentre);
  if (!irisCentre) return null;
  return {
    face: face as number, side, box: [x!, y!, w!, h!], ring: points, openness, irisCentre, irisRadius, gate,
    atlas: [left!, top!, width!, height!], scale,
  };
}

/** The reply's facts.eyes as the app keeps it; null when missing, more than EYES_MOST entries, or any entry malformed. */
export function eyeFacts(value: unknown): EyeFact[] | null {
  if (!Array.isArray(value) || value.length > EYES_MOST) return null;
  const out: EyeFact[] = [];
  for (const entry of value) {
    const eye = eyeFact(entry);
    if (!eye) return null;
    out.push(eye);
  }
  return out;
}

/** The eyes of one face (0 = the largest), in side order. */
export function eyesOfFace(eyes: readonly EyeFact[], face: number): EyeFact[] {
  return eyes.filter((eye) => eye.face === face).sort((a, b) => a.side - b.side);
}

/**
 * An eye's box in whole photo pixels [x, y, w, h]: each `Math.round(fraction × size)` (the engine snapped the box to its
 * integer crop, so round(w·W) is the atlas crop's width), kept inside the photo (at least one pixel).
 */
export function boxPixels(eye: EyeFact, photo: { width: number; height: number }): [number, number, number, number] {
  const [fx, fy, fw, fh] = eye.box;
  const x = Math.min(Math.max(Math.round(fx * photo.width), 0), photo.width - 1);
  const y = Math.min(Math.max(Math.round(fy * photo.height), 0), photo.height - 1);
  const w = Math.max(1, Math.min(Math.round(fw * photo.width), photo.width - x));
  const h = Math.max(1, Math.min(Math.round(fh * photo.height), photo.height - y));
  return [x, y, w, h];
}

/** The lowest `face` value present (the largest face that has eyes; never a literal 0), null for an empty list. */
export function firstFace(eyes: readonly EyeFact[]): number | null {
  return eyes.length === 0 ? null : Math.min(...eyes.map((eye) => eye.face));
}
