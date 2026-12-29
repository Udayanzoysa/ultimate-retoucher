import type { RetouchBundle } from "../bundle.ts";
import { applyFinish } from "../finish.ts";
import type { RetouchToolDef } from "./types.ts";

function layer(bundle: RetouchBundle, name: string): Float32Array {
  const found = bundle.layers.get(name);
  if (!found) throw new Error(`Retouch bundle is missing layer "${name}".`);
  return found.data;
}

/** out = base + skinMask * (volume * macro + microContrast * micro), before sharpening. */
export const volumeTool: RetouchToolDef = {
  code: "PORTRAIT_VOLUME",
  sliderKeys: ["volume", "microContrast", "sharpen"],
  labels: { volume: "Volume", microContrast: "Micro-contrast", sharpen: "Sharpen" },
  compositeCpu(bundle, sliders, out) {
    const base = layer(bundle, "base");
    const mask = layer(bundle, "skinMask");
    const macro = layer(bundle, "macro");
    const micro = layer(bundle, "micro");
    const { volume = 0, microContrast = 0, sharpen = 0 } = sliders;
    for (let p = 0; p < mask.length; p += 1) {
      const i = p * 3;
      const delta = mask[p] * (volume * macro[p] + microContrast * micro[p]);
      for (let c = 0; c < 3; c += 1) out[i + c] = base[i + c] + delta;
    }
    applyFinish(bundle, sharpen, out);
  },
  // Line-for-line transliteration of compositeCpu above (finish pass lives in glsl.ts).
  fragment: `
vec3 composite(ivec2 p) {
  vec3 base = fetch3(t_base, p);
  float mask = fetch1(t_skinMask, p);
  float macro = fetch1(t_macro, p);
  float micro = fetch1(t_micro, p);
  float delta = u_volume * macro + u_microContrast * micro;
  return base + mask * delta;
}
`,
};
