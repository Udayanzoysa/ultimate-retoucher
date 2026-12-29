import type { RetouchBundle } from "../bundle.ts";
import { applyFinish } from "../finish.ts";
import type { RetouchToolDef } from "./types.ts";

/** Grid levels per axis of the 33^3 `lut` layer. */
export const LUT_GRID = 33;
/**
 * The `lut` layer is 1089 wide, 33 high, RGB: entry (r, g, b) (each 0..32) is at x = r + 33 b, y = g,
 * so channel c is data[(g * 1089 + r + 33 * b) * 3 + c].
 */
export const LUT_WIDTH = LUT_GRID * LUT_GRID;
const STEPS = LUT_GRID - 1;

function layer(bundle: RetouchBundle, name: string): Float32Array {
  const found = bundle.layers.get(name);
  if (!found) throw new Error(`Retouch bundle is missing layer "${name}".`);
  return found.data;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Trilinear lookup, the rule shared with backend reference_match.trilinear and the GLSL below. Per channel:
 * p = clamp(v, 0, 1) * 32; i0 = floor(p); i1 = min(i0 + 1, 32); f = p - i0; then lerp along r, then g, then b:
 * c00 = lerp(L[r0,g0,b0], L[r1,g0,b0], fr), c10 = (r0..r1 at g1, b0), c01 = (g0, b1), c11 = (g1, b1);
 * C = lerp(lerp(c00, c10, fg), lerp(c01, c11, fg), fb). At a grid point every f is 0: the entry itself.
 */
export function lutLookup(lut: Float32Array, r: number, g: number, b: number, out: Float32Array): void {
  const pr = (r < 0 ? 0 : r > 1 ? 1 : r) * STEPS;
  const pg = (g < 0 ? 0 : g > 1 ? 1 : g) * STEPS;
  const pb = (b < 0 ? 0 : b > 1 ? 1 : b) * STEPS;
  const r0 = Math.floor(pr), g0 = Math.floor(pg), b0 = Math.floor(pb);
  const r1 = Math.min(r0 + 1, STEPS), g1 = Math.min(g0 + 1, STEPS), b1 = Math.min(b0 + 1, STEPS);
  const fr = pr - r0, fg = pg - g0, fb = pb - b0;
  const entry = (ri: number, gi: number, bi: number) => (gi * LUT_WIDTH + ri + LUT_GRID * bi) * 3;
  const e000 = entry(r0, g0, b0), e100 = entry(r1, g0, b0), e010 = entry(r0, g1, b0), e110 = entry(r1, g1, b0);
  const e001 = entry(r0, g0, b1), e101 = entry(r1, g0, b1), e011 = entry(r0, g1, b1), e111 = entry(r1, g1, b1);
  for (let c = 0; c < 3; c += 1) {
    const c00 = lerp(lut[e000 + c], lut[e100 + c], fr);
    const c10 = lerp(lut[e010 + c], lut[e110 + c], fr);
    const c01 = lerp(lut[e001 + c], lut[e101 + c], fr);
    const c11 = lerp(lut[e011 + c], lut[e111 + c], fr);
    out[c] = lerp(lerp(c00, c10, fg), lerp(c01, c11, fg), fb);
  }
}

/**
 * C = trilinear(lut, B); K = C - luma(C) + luma(B); T = lerp(K, C, s.toneMatch);
 * out = B + s.strength (1 - 0.7 s.skinProtection M) (T - B).
 */
export const referenceMatchTool: RetouchToolDef = {
  code: "REFERENCE_COLOR_MATCHING",
  sliderKeys: ["strength", "skinProtection", "toneMatch", "sharpen"],
  labels: {
    strength: "Match strength",
    skinProtection: "Skin protection",
    toneMatch: "Colour only ↔ Colour + tone",
    sharpen: "Sharpen",
  },
  compositeCpu(bundle, sliders, out) {
    const base = layer(bundle, "base");
    const lutLayer = bundle.layers.get("lut");
    if (!lutLayer || lutLayer.width !== LUT_WIDTH || lutLayer.height !== LUT_GRID || lutLayer.channels !== 3) {
      throw new Error('Retouch bundle "lut" layer must be 1089x33 RGB.');
    }
    const lut = lutLayer.data;
    const mask = bundle.layers.get("skinMask")?.data;
    const { strength = 0, skinProtection = 0, toneMatch = 0, sharpen = 0 } = sliders;
    const matched = new Float32Array(3);
    const pixels = base.length / 3;
    for (let p = 0; p < pixels; p += 1) {
      const i = p * 3;
      const r = base[i], g = base[i + 1], b = base[i + 2];
      lutLookup(lut, r, g, b, matched);
      const lumaBase = 0.299 * r + 0.587 * g + 0.114 * b;
      const lumaMatched = 0.299 * matched[0] + 0.587 * matched[1] + 0.114 * matched[2];
      const weight = strength * (1 - 0.7 * skinProtection * (mask ? mask[p] : 0));
      for (let c = 0; c < 3; c += 1) {
        const keep = matched[c] - lumaMatched + lumaBase;
        const target = keep + (matched[c] - keep) * toneMatch;
        out[i + c] = base[i + c] + weight * (target - base[i + c]);
      }
    }
    applyFinish(bundle, sharpen, out);
  },
  // Line-for-line transliteration of compositeCpu and lutLookup above (finish pass lives in glsl.ts).
  // The lut texture is 1089x33 RGB16F, read with texelFetch at (r + 33 b, g): no filtering, the interpolation is explicit.
  fragment: `
vec3 lutEntry(int r, int g, int b) {
  return texelFetch(t_lut, ivec2(r + 33 * b, g), 0).rgb;
}

vec3 lerp3(vec3 a, vec3 b, float t) {
  return a + (b - a) * t;
}

vec3 lutLookup(vec3 value) {
  vec3 position = clamp(value, 0.0, 1.0) * 32.0;
  ivec3 i0 = ivec3(floor(position));
  ivec3 i1 = min(i0 + 1, ivec3(32));
  vec3 f = position - vec3(i0);
  vec3 c00 = lerp3(lutEntry(i0.r, i0.g, i0.b), lutEntry(i1.r, i0.g, i0.b), f.r);
  vec3 c10 = lerp3(lutEntry(i0.r, i1.g, i0.b), lutEntry(i1.r, i1.g, i0.b), f.r);
  vec3 c01 = lerp3(lutEntry(i0.r, i0.g, i1.b), lutEntry(i1.r, i0.g, i1.b), f.r);
  vec3 c11 = lerp3(lutEntry(i0.r, i1.g, i1.b), lutEntry(i1.r, i1.g, i1.b), f.r);
  return lerp3(lerp3(c00, c10, f.g), lerp3(c01, c11, f.g), f.b);
}

vec3 composite(ivec2 p) {
  vec3 base = fetch3(t_base, p);
  vec3 matched = lutLookup(base);
  vec3 keep = matched - luma(matched) + luma(base);
  vec3 target = keep + (matched - keep) * u_toneMatch;
  float weight = u_strength * (1.0 - 0.7 * u_skinProtection * skinMaskOrZero(p));
  return base + weight * (target - base);
}
`,
};
