import type { RetouchBundle } from "../bundle.ts";
import { applyFinish } from "../finish.ts";
import type { RetouchToolDef } from "./types.ts";

function layer(bundle: RetouchBundle, name: string): Float32Array {
  const found = bundle.layers.get(name);
  if (!found) throw new Error(`Retouch bundle is missing layer "${name}".`);
  return found.data;
}

/** out = B + garmentMask (0.55 s.creaseSoftening creaseDelta + s.colorEvenness colorDelta). */
export const fabricTool: RetouchToolDef = {
  code: "FABRIC_RETOUCHING",
  sliderKeys: ["creaseSoftening", "colorEvenness", "sharpen"],
  labels: { creaseSoftening: "Crease softening", colorEvenness: "Colour evenness", sharpen: "Sharpen" },
  compositeCpu(bundle, sliders, out) {
    const base = layer(bundle, "base");
    const mask = layer(bundle, "garmentMask");
    const creaseDelta = layer(bundle, "creaseDelta");
    const colorDelta = layer(bundle, "colorDelta");
    const { creaseSoftening = 0, colorEvenness = 0, sharpen = 0 } = sliders;
    for (let p = 0; p < mask.length; p += 1) {
      const i = p * 3;
      const crease = 0.55 * creaseSoftening * creaseDelta[p];
      for (let c = 0; c < 3; c += 1) out[i + c] = base[i + c] + mask[p] * (crease + colorEvenness * colorDelta[i + c]);
    }
    applyFinish(bundle, sharpen, out);
  },
  // Line-for-line transliteration of compositeCpu above (finish pass lives in glsl.ts).
  fragment: `
vec3 composite(ivec2 p) {
  vec3 base = fetch3(t_base, p);
  float mask = fetch1(t_garmentMask, p);
  float creaseDelta = fetch1(t_creaseDelta, p);
  vec3 colorDelta = fetch3(t_colorDelta, p);
  float crease = 0.55 * u_creaseSoftening * creaseDelta;
  return base + mask * (crease + u_colorEvenness * colorDelta);
}
`,
};
