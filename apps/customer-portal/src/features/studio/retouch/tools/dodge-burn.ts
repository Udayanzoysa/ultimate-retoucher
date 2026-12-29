import type { RetouchBundle } from "../bundle.ts";
import { applyFinish } from "../finish.ts";
import type { RetouchToolDef } from "./types.ts";

function layer(bundle: RetouchBundle, name: string): Float32Array {
  const found = bundle.layers.get(name);
  if (!found) throw new Error(`Retouch bundle is missing layer "${name}".`);
  return found.data;
}

/** out = B + M (s.lift dodge + s.deepen burn); dodge >= 0, burn <= 0. */
export const dodgeBurnTool: RetouchToolDef = {
  code: "DODGE_BURN",
  sliderKeys: ["lift", "deepen", "sharpen"],
  labels: { lift: "Lift shadows", deepen: "Tone down highlights", sharpen: "Sharpen" },
  compositeCpu(bundle, sliders, out) {
    const base = layer(bundle, "base");
    const mask = layer(bundle, "skinMask");
    const dodge = layer(bundle, "dodge");
    const burn = layer(bundle, "burn");
    const { lift = 0, deepen = 0, sharpen = 0 } = sliders;
    for (let p = 0; p < mask.length; p += 1) {
      const i = p * 3;
      const delta = lift * dodge[p] + deepen * burn[p];
      for (let c = 0; c < 3; c += 1) out[i + c] = base[i + c] + mask[p] * delta;
    }
    applyFinish(bundle, sharpen, out);
  },
  // Line-for-line transliteration of compositeCpu above (finish pass lives in glsl.ts).
  fragment: `
vec3 composite(ivec2 p) {
  vec3 base = fetch3(t_base, p);
  float mask = fetch1(t_skinMask, p);
  float dodge = fetch1(t_dodge, p);
  float burn = fetch1(t_burn, p);
  float delta = u_lift * dodge + u_deepen * burn;
  return base + mask * delta;
}
`,
};
