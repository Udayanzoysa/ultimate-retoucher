import type { RetouchBundle } from "../bundle.ts";
import { applyFinish } from "../finish.ts";
import type { RetouchToolDef } from "./types.ts";

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

function layer(bundle: RetouchBundle, name: string): Float32Array {
  const found = bundle.layers.get(name);
  if (!found) throw new Error(`Retouch bundle is missing layer "${name}".`);
  return found.data;
}

export const skinTool: RetouchToolDef = {
  code: "SKIN_RETOUCHING",
  sliderKeys: ["smoothing", "texture", "toneEvenness", "sharpen"],
  labels: { smoothing: "Smoothing", texture: "Texture", toneEvenness: "Tone evenness", sharpen: "Sharpen" },
  compositeCpu(bundle, sliders, out) {
    const base = layer(bundle, "base");
    const low = layer(bundle, "low");
    const lowSmooth = layer(bundle, "lowSmooth");
    const lowEven = layer(bundle, "lowEven");
    const mask = layer(bundle, "skinMask");
    const { smoothing = 0, texture = 0, toneEvenness = 0, sharpen = 0 } = sliders;
    const keep = 0.4 + 0.6 * texture;
    const L = [0, 0, 0];
    for (let p = 0; p < mask.length; p += 1) {
      const i = p * 3;
      for (let c = 0; c < 3; c += 1) L[c] = low[i + c] + (lowSmooth[i + c] - low[i + c]) * smoothing;
      const lumaL = luma(L[0], L[1], L[2]);
      const lumaEven = luma(lowEven[i], lowEven[i + 1], lowEven[i + 2]);
      for (let c = 0; c < 3; c += 1) {
        const tone = L[c] + toneEvenness * ((lowEven[i + c] - lumaEven) - (L[c] - lumaL));
        L[c] = tone;
      }
      for (let c = 0; c < 3; c += 1) {
        const S = L[c] + (base[i + c] - low[i + c]) * keep;
        out[i + c] = base[i + c] + mask[p] * (S - base[i + c]);
      }
    }
    applyFinish(bundle, sharpen, out);
  },
  // Line-for-line transliteration of compositeCpu above (finish pass lives in glsl.ts).
  fragment: `
vec3 composite(ivec2 p) {
  vec3 base = fetch3(t_base, p);
  vec3 low = fetch3(t_low, p);
  vec3 lowSmooth = fetch3(t_lowSmooth, p);
  vec3 lowEven = fetch3(t_lowEven, p);
  float mask = fetch1(t_skinMask, p);
  float keep = 0.4 + 0.6 * u_texture;
  vec3 L = low + (lowSmooth - low) * u_smoothing;
  float lumaL = luma(L);
  float lumaEven = luma(lowEven);
  L = L + u_toneEvenness * ((lowEven - lumaEven) - (L - lumaL));
  vec3 S = L + (base - low) * keep;
  return base + mask * (S - base);
}
`,
};
