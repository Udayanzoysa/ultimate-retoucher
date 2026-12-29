import type { RetouchBundle } from "../bundle.ts";
import { applyFinish } from "../finish.ts";
import type { RetouchToolDef } from "./types.ts";

/** Entries in the fixed-size `curve` layer (width 256, height 1, RGB): entry i, channel c is data[i * 3 + c]. */
export const CURVE_ENTRIES = 256;

function layer(bundle: RetouchBundle, name: string): Float32Array {
  const found = bundle.layers.get(name);
  if (!found) throw new Error(`Retouch bundle is missing layer "${name}".`);
  return found.data;
}

/**
 * The lookup rule shared with backend colour_correction.lookup and the GLSL below:
 * x = clamp(v, 0, 1) * 255; i0 = floor(x); i1 = min(i0 + 1, 255); f = x - i0;
 * curve(v) = table[i0] + (table[i1] - table[i0]) * f.
 */
export function curveLookup(curve: Float32Array, channel: number, value: number): number {
  const x = (value < 0 ? 0 : value > 1 ? 1 : value) * (CURVE_ENTRIES - 1);
  const i0 = Math.floor(x);
  const i1 = Math.min(i0 + 1, CURVE_ENTRIES - 1);
  const f = x - i0;
  const low = curve[i0 * 3 + channel];
  return low + (curve[i1 * 3 + channel] - low) * f;
}

/** C_c = curve_c(B_c); out = B + s.strength (1 - 0.7 s.skinProtection M) (C - B). */
export const colourCorrectionTool: RetouchToolDef = {
  code: "COLOR_CORRECTION",
  sliderKeys: ["strength", "skinProtection", "sharpen"],
  labels: { strength: "Correction strength", skinProtection: "Skin protection", sharpen: "Sharpen" },
  compositeCpu(bundle, sliders, out) {
    const base = layer(bundle, "base");
    const curveLayer = bundle.layers.get("curve");
    if (!curveLayer || curveLayer.width !== CURVE_ENTRIES || curveLayer.height !== 1 || curveLayer.channels !== 3) {
      throw new Error('Retouch bundle "curve" layer must be 256x1 RGB.');
    }
    const curve = curveLayer.data;
    const mask = bundle.layers.get("skinMask")?.data;
    const { strength = 0, skinProtection = 0, sharpen = 0 } = sliders;
    const pixels = base.length / 3;
    for (let p = 0; p < pixels; p += 1) {
      const i = p * 3;
      const weight = strength * (1 - 0.7 * skinProtection * (mask ? mask[p] : 0));
      for (let c = 0; c < 3; c += 1) {
        const value = base[i + c];
        out[i + c] = value + weight * (curveLookup(curve, c, value) - value);
      }
    }
    applyFinish(bundle, sharpen, out);
  },
  // Line-for-line transliteration of compositeCpu and curveLookup above (finish pass lives in glsl.ts).
  // The curve texture is 256x1 RGB16F, read with texelFetch at (i, 0): no filtering, the interpolation is explicit.
  fragment: `
float curveLookup(int channel, float value) {
  float x = clamp(value, 0.0, 1.0) * 255.0;
  int i0 = int(floor(x));
  int i1 = min(i0 + 1, 255);
  float f = x - float(i0);
  float low = texelFetch(t_curve, ivec2(i0, 0), 0)[channel];
  return low + (texelFetch(t_curve, ivec2(i1, 0), 0)[channel] - low) * f;
}

vec3 composite(ivec2 p) {
  vec3 base = fetch3(t_base, p);
  float weight = u_strength * (1.0 - 0.7 * u_skinProtection * skinMaskOrZero(p));
  vec3 corrected = vec3(curveLookup(0, base.r), curveLookup(1, base.g), curveLookup(2, base.b));
  return base + weight * (corrected - base);
}
`,
};
