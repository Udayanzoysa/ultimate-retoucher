/**
 * The formula the window adds the tools' change pictures with (spec §7), on the CPU. The engine's `combine` and the
 * screen's shader give the same numbers (hw = hand.a*f.heal, M = the mask, 1 where there is none):
 *   R = clip(O + heal.rgb*heal.a*step(healGate, healScore)*f.heal*(1 - hw) + hand.rgb*hw
 *            + even*f.even + eyeVessels*f.eyeVessels + eyeBrilliance*f.eyeBrilliance
 *            + skinTone*f.skinTone + dodgeBurn*f.dodgeBurn + volume*f.volume*M
 *            + fabric.rgb*f.fabricColour + fabric.a*f.fabricCrease, 0, 1)
 * Nothing here may import Electron or touch the DOM.
 */
import { boxPixels, FEATHER_PX } from "./eyes.ts";
import type { EyeFact } from "./eyes.ts";
import type { ChangeName, Factors, ToolId } from "./retouch.ts";

export type Size = { width: number; height: number };
/** A buffer's view of the photo: the photo coordinate of its first pixel's top-left corner, photo pixels per buffer pixel, its size. */
export type Window = { x: number; y: number; step: number; width: number; height: number };
/** The three eye atlases as floats (rgb interleaved), all the same size. */
export type EyeAtlases = {
  width: number; height: number; base: Float32Array; eyeVessels: Float32Array; eyeBrilliance: Float32Array;
};

/** Decodes IEEE half floats (±0, subnormals, normals, ±Infinity, NaN). */
export function halfToFloat(bits: Uint16Array): Float32Array {
  const out = new Float32Array(bits.length);
  for (let i = 0; i < bits.length; i++) {
    const h = bits[i]!;
    const sign = h & 0x8000 ? -1 : 1;
    const exponent = (h >> 10) & 0x1f;
    const fraction = h & 0x3ff;
    if (exponent === 0) out[i] = sign * fraction * 2 ** -24;
    else if (exponent === 0x1f) out[i] = fraction ? NaN : sign * Infinity;
    else out[i] = sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
  }
  return out;
}

/** The names added after the heals, in the engine's order. All are 1 or 3 channels. */
const ADDED: readonly ["even" | "eyeVessels" | "eyeBrilliance" | "skinTone" | "dodgeBurn" | "volume", number][] = [
  ["even", 3],
  ["eyeVessels", 3],
  ["eyeBrilliance", 3],
  ["skinTone", 3],
  ["dodgeBurn", 1],
  ["volume", 1],
];

/**
 * The terms combinePixels adds to the base, unclamped (rgb interleaved, at `size`). Each change is interleaved at that
 * size (heal, hand and fabric have 4 channels, healScore 1, even, skinTone, eyeVessels and eyeBrilliance 3, dodgeBurn
 * and volume 1). A change that is missing adds 0, and so does heal without its score. `mask` is Portrait Volume's
 * painted mask at the same size, 0..255 read as /255; without it M = 1. The inputs are not modified.
 */
export function sumTerms(
  size: Size,
  changes: Partial<Record<ChangeName, Float32Array>>,
  f: Factors,
  mask?: Uint8Array,
): Float32Array {
  const count = size.width * size.height;
  if (mask !== undefined && mask.length !== count) {
    throw new Error(`The Portrait Volume mask has ${mask.length} pixels; the photo has ${count}.`);
  }
  const out = new Float32Array(count * 3);
  const { heal, healScore, hand, fabric } = changes;
  if (hand) {
    for (let p = 0; p < count; p++) {
      const hw = hand[p * 4 + 3]! * f.heal;
      for (let c = 0; c < 3; c++) out[p * 3 + c] = out[p * 3 + c]! + hand[p * 4 + c]! * hw;
    }
  }
  if (heal && healScore) {
    for (let p = 0; p < count; p++) {
      if (!(healScore[p]! >= f.healGate)) continue;
      const own = 1 - (hand ? hand[p * 4 + 3]! * f.heal : 0);
      const k = heal[p * 4 + 3]! * f.heal * own;
      for (let c = 0; c < 3; c++) out[p * 3 + c] = out[p * 3 + c]! + heal[p * 4 + c]! * k;
    }
  }
  for (const [name, channels] of ADDED) {
    const change = changes[name];
    if (!change) continue;
    const factor = f[name];
    const masked = name === "volume" && mask !== undefined;
    for (let p = 0; p < count; p++) {
      const k = masked ? factor * (mask[p]! / 255) : factor;
      for (let c = 0; c < 3; c++) {
        out[p * 3 + c] = out[p * 3 + c]! + change[p * channels + (channels === 1 ? 0 : c)]! * k;
      }
    }
  }
  if (fabric) {
    for (let p = 0; p < count; p++) {
      const crease = fabric[p * 4 + 3]! * f.fabricCrease;
      for (let c = 0; c < 3; c++) out[p * 3 + c] = out[p * 3 + c]! + fabric[p * 4 + c]! * f.fabricColour + crease;
    }
  }
  return out;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * `base` is rgb interleaved (0..1); the result is `clamp(base + sumTerms(size, changes, f, mask))` (see sumTerms for
 * the changes and the mask). The inputs are not modified.
 */
export function combinePixels(
  base: Float32Array,
  size: Size,
  changes: Partial<Record<ChangeName, Float32Array>>,
  f: Factors,
  mask?: Uint8Array,
): Float32Array {
  const terms = sumTerms(size, changes, f, mask);
  const out = new Float32Array(terms.length);
  for (let i = 0; i < out.length; i++) out[i] = clamp01(base[i]! + terms[i]!);
  return out;
}

/**
 * An eye box's feather weight at photo point (px, py): 0 outside the box, 1 from FEATHER_PX inside every edge, linear
 * between, `clamp(min(distances to the four edges) / FEATHER_PX, 0, 1)`. The point is inside only when strictly
 * within: on an edge the weight is 0. `box` is [x, y, w, h] in photo pixels.
 */
export function featherWeight(px: number, py: number, box: [number, number, number, number]): number {
  const [x, y, w, h] = box;
  const d = Math.min(px - x, x + w - px, py - y, y + h - py);
  return d <= 0 ? 0 : Math.min(1, d / FEATHER_PX);
}

/**
 * The window's pixels as rgba (the CPU reference of the Compare view's window mode; the GLSL mirrors it line for line).
 * `base`, `changes` and `mask` are at the screen copy's size `screen`; `photo` is the full photo's size.
 * For buffer pixel (i, j) the centre is (window.x + (i + 0.5)·step, window.y + (j + 0.5)·step) in photo pixels; a
 * centre outside [0, photo.width) × [0, photo.height) gives rgba 0. Rounding: the screen texel is the floor of the
 * centre times the screen-to-photo ratio, clamped to the screen copy (nearest). Outside every eye box the pixel is
 * `clamp(base + others + eyeVessels·f.eyeVessels + eyeBrilliance·f.eyeBrilliance)` at that texel, where `others`
 * is sumTerms without the two eye terms. With atlases, the first eye in list order whose featherWeight is > 0 gives
 * w. An eye of scale 1 reads its atlas nearest: the texel is the eye's atlas origin + floor(centre) − the box origin,
 * clamped to the eye's atlas rectangle. A reduced eye (scale < 1) reads its atlas linearly: the centre maps into its
 * atlas place, u = (cx − x0)·aw / (x1 − x0) and v = (cy − y0)·ah / (y1 − y0) (texel centres at k + 0.5), and the four
 * texels around (u − 0.5, v − 0.5), each clamped to the place, blend bilinearly, for each of the three atlases. Then
 * `inside = clamp(atlas base + others + atlas eye terms × their factors)`; the result is
 * `outside + (inside − outside)·w`. Box edges come from boxPixels (Math.round, half up); the engine's Python round
 * is half-to-even, but the boxes are integer crops (R13), so no box edge sits on a half and both sides agree.
 * The linear mapping divides by the box size, so it assumes the box is not clipped by the photo's edge (the engine's
 * boxes are integer crops inside the photo, R13).
 * Without atlases or eyes w = 0 everywhere. The inputs are not modified.
 */
export function windowPixels(
  base: Float32Array,
  screen: Size,
  photo: Size,
  changes: Partial<Record<ChangeName, Float32Array>>,
  f: Factors,
  mask: Uint8Array | undefined,
  atlases: EyeAtlases | null,
  eyes: readonly EyeFact[],
  window: Window,
): Float32Array {
  const { eyeVessels, eyeBrilliance } = changes;
  const others = sumTerms(screen, { ...changes, eyeVessels: undefined, eyeBrilliance: undefined }, f, mask);
  const boxes = atlases ? eyes.map((eye) => ({ eye, box: boxPixels(eye, photo) })) : [];
  const out = new Float32Array(window.width * window.height * 4);
  const eyeBase = [0, 0, 0];
  const eyeV = [0, 0, 0];
  const eyeB = [0, 0, 0];
  for (let j = 0; j < window.height; j++) {
    const cy = window.y + (j + 0.5) * window.step;
    for (let i = 0; i < window.width; i++) {
      const cx = window.x + (i + 0.5) * window.step;
      if (!(cx >= 0 && cx < photo.width && cy >= 0 && cy < photo.height)) continue;
      const sx = Math.min(screen.width - 1, Math.max(0, Math.floor((cx * screen.width) / photo.width)));
      const sy = Math.min(screen.height - 1, Math.max(0, Math.floor((cy * screen.height) / photo.height)));
      const at = (sy * screen.width + sx) * 3;
      let w = 0;
      for (const { eye, box } of boxes) {
        const weight = featherWeight(cx, cy, box);
        if (!(weight > 0)) continue;
        const [left, top, width, height] = eye.atlas;
        if (eye.scale < 1) {
          const u = ((cx - box[0]) * width) / box[2];
          const v = ((cy - box[1]) * height) / box[3];
          const fx = u - 0.5;
          const fy = v - 0.5;
          const ix = Math.floor(fx);
          const iy = Math.floor(fy);
          const tx = fx - ix;
          const ty = fy - iy;
          const col = (k: number) => left + Math.min(Math.max(k, 0), width - 1);
          const row = (k: number) => top + Math.min(Math.max(k, 0), height - 1);
          const a00 = (row(iy) * atlases!.width + col(ix)) * 3;
          const a01 = (row(iy) * atlases!.width + col(ix + 1)) * 3;
          const a10 = (row(iy + 1) * atlases!.width + col(ix)) * 3;
          const a11 = (row(iy + 1) * atlases!.width + col(ix + 1)) * 3;
          for (let c = 0; c < 3; c++) {
            for (const [plane, into] of [[atlases!.base, eyeBase], [atlases!.eyeVessels, eyeV], [atlases!.eyeBrilliance, eyeB]] as const) {
              const upper = plane[a00 + c]! * (1 - tx) + plane[a01 + c]! * tx;
              const lower = plane[a10 + c]! * (1 - tx) + plane[a11 + c]! * tx;
              into[c] = upper * (1 - ty) + lower * ty;
            }
          }
        } else {
          const ax = Math.min(left + width - 1, Math.max(left, left + Math.floor(cx) - box[0]));
          const ay = Math.min(top + height - 1, Math.max(top, top + Math.floor(cy) - box[1]));
          const a = (ay * atlases!.width + ax) * 3;
          for (let c = 0; c < 3; c++) {
            eyeBase[c] = atlases!.base[a + c]!;
            eyeV[c] = atlases!.eyeVessels[a + c]!;
            eyeB[c] = atlases!.eyeBrilliance[a + c]!;
          }
        }
        w = weight;
        break;
      }
      const o = (j * window.width + i) * 4;
      for (let c = 0; c < 3; c++) {
        const eyesScreen = (eyeVessels ? eyeVessels[at + c]! * f.eyeVessels : 0)
          + (eyeBrilliance ? eyeBrilliance[at + c]! * f.eyeBrilliance : 0);
        const outside = clamp01(base[at + c]! + others[at + c]! + eyesScreen);
        if (w > 0) {
          const inside = clamp01(eyeBase[c]! + others[at + c]! + eyeV[c]! * f.eyeVessels + eyeB[c]! * f.eyeBrilliance);
          out[o + c] = outside + (inside - outside) * w;
        } else {
          out[o + c] = outside;
        }
      }
      out[o + 3] = 1;
    }
  }
  return out;
}

/**
 * Stretches a mask to `width` x `height` (bilinear, pixel centres aligned). A mask that already has that size is
 * returned as it is.
 */
export function stretchMask(
  mask: { width: number; height: number; data: Uint8Array },
  width: number,
  height: number,
): Uint8Array {
  if (mask.width === width && mask.height === height) return mask.data;
  const out = new Uint8Array(width * height);
  const at = (x: number, y: number) => mask.data[y * mask.width + x]!;
  for (let y = 0; y < height; y++) {
    const sy = Math.min(mask.height - 1, Math.max(0, ((y + 0.5) * mask.height) / height - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(mask.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < width; x++) {
      const sx = Math.min(mask.width - 1, Math.max(0, ((x + 0.5) * mask.width) / width - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(mask.width - 1, x0 + 1);
      const fx = sx - x0;
      const top = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
      const bottom = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
      out[y * width + x] = Math.round(top * (1 - fy) + bottom * fy);
    }
  }
  return out;
}

/** Show changes (spec §6): one tint colour per term. Heal's automatic term is cyan and its hand term magenta. */
export const TINT_COLOURS = {
  heal: [0, 1, 1],
  hand: [1, 0, 1],
  skinTone: [0.6, 0.3, 1], // violet
  dodgeBurn: [0.2, 0.45, 1], // blue
  volume: [1, 0.85, 0], // yellow
  fabric: [0.2, 1, 0.35], // green
  eyeVessels: [1, 0.5, 0], // orange
  eyeBrilliance: [0, 0.6, 0.5], // teal
} as const satisfies Record<string, readonly [number, number, number]>;

export type TintTerm = keyof typeof TINT_COLOURS;
/** How much each term changes one pixel: the largest channel of the term's absolute value, at the current sliders. */
export type Terms = Record<TintTerm, number>;
/** The tool Show changes tints, or null for all of them; `brush` darkens what a Volume brush has painted away. */
export type ShowMode = { tool: ToolId | null; brush: boolean };

const TERMS_OF: Record<ToolId, readonly TintTerm[]> = {
  heal: ["heal", "hand"],
  skinTone: ["skinTone"],
  dodgeBurn: ["dodgeBurn"],
  volume: ["volume"],
  fabric: ["fabric"],
  eyeVessels: ["eyeVessels"],
  eyeBrilliance: ["eyeBrilliance"],
};
const TINT_ORDER: readonly TintTerm[] = [
  "heal", "hand", "skinTone", "dodgeBurn", "volume", "fabric", "eyeVessels", "eyeBrilliance",
];

/**
 * The overlay of one pixel: its colour (the terms' colours weighted by their size), its alpha
 * `min(1, sum·255/8)·0.6` over the terms of `tool` (all of them when null) and `dark`, the share the picture is
 * darkened by: `0.45·(1 − m)` in brush mode, else 0. `m` is the mask, 0..1.
 */
export function tintOf(
  terms: Terms,
  tool: ToolId | null,
  brush: boolean,
  m: number,
): { rgb: [number, number, number]; alpha: number; dark: number } {
  const shown = tool === null ? TINT_ORDER : TERMS_OF[tool];
  let sum = 0;
  const rgb: [number, number, number] = [0, 0, 0];
  for (const name of shown) {
    const w = terms[name];
    sum += w;
    for (let c = 0; c < 3; c++) rgb[c] += TINT_COLOURS[name][c]! * w;
  }
  const dark = brush ? 0.45 * (1 - m) : 0;
  if (!(sum > 0)) return { rgb: [0, 0, 0], alpha: 0, dark };
  return { rgb: [rgb[0] / sum, rgb[1] / sum, rgb[2] / sum], alpha: Math.min(1, (sum * 255) / 8) * 0.6, dark };
}

/** The terms of pixel `p` (the same ones `combinePixels` adds), as sizes for `tintOf`. `m` is the mask, 0..1. */
export function tintTerms(
  p: number,
  changes: Partial<Record<ChangeName, Float32Array>>,
  f: Factors,
  m: number,
): Terms {
  const { heal, healScore, hand, fabric, even, skinTone, dodgeBurn, volume, eyeVessels, eyeBrilliance } = changes;
  const hw = hand ? hand[p * 4 + 3]! * f.heal : 0;
  const gate = heal && healScore && healScore[p]! >= f.healGate ? 1 : 0;
  const largest = (term: (c: number) => number) => Math.max(Math.abs(term(0)), Math.abs(term(1)), Math.abs(term(2)));
  const one = (change: Float32Array | undefined, k: number) => (change ? Math.abs(change[p]!) * k : 0);
  return {
    heal: largest((c) =>
      (heal ? heal[p * 4 + c]! * heal[p * 4 + 3]! * gate * f.heal * (1 - hw) : 0) + (even ? even[p * 3 + c]! * f.even : 0)),
    hand: hand ? largest((c) => hand[p * 4 + c]! * hw) : 0,
    skinTone: skinTone ? largest((c) => skinTone[p * 3 + c]! * f.skinTone) : 0,
    dodgeBurn: one(dodgeBurn, f.dodgeBurn),
    volume: one(volume, f.volume * m),
    fabric: fabric ? largest((c) => fabric[p * 4 + c]! * f.fabricColour + fabric[p * 4 + 3]! * f.fabricCrease) : 0,
    eyeVessels: eyeVessels ? largest((c) => eyeVessels[p * 3 + c]! * f.eyeVessels) : 0,
    eyeBrilliance: eyeBrilliance ? largest((c) => eyeBrilliance[p * 3 + c]! * f.eyeBrilliance) : 0,
  };
}

/** `rgb` (the combined picture) with the Show changes overlay of `mode` on top. `rgb` is not modified. */
export function showPixels(
  rgb: Float32Array,
  size: { width: number; height: number },
  changes: Partial<Record<ChangeName, Float32Array>>,
  f: Factors,
  mask: Uint8Array | undefined,
  mode: ShowMode,
): Float32Array {
  const count = size.width * size.height;
  const out = new Float32Array(rgb.subarray(0, count * 3));
  for (let p = 0; p < count; p++) {
    const m = mask ? mask[p]! / 255 : 1;
    const tint = tintOf(tintTerms(p, changes, f, m), mode.tool, mode.brush, m);
    for (let c = 0; c < 3; c++) {
      out[p * 3 + c] = (out[p * 3 + c]! * (1 - tint.alpha) + tint.rgb[c]! * tint.alpha) * (1 - tint.dark);
    }
  }
  return out;
}

/** One string for every number in `f`, so a redraw can tell when any factor moved (a new field is included at once). */
export function factorsKey(f: Factors): string {
  return Object.keys(f).sort().map((name) => `${name}=${f[name as keyof Factors]}`).join(" ");
}
