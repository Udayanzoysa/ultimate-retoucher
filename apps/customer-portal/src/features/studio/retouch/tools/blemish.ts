import type { RetouchBundle } from "../bundle.ts";
import { applyFinish } from "../finish.ts";
import type { RetouchToolDef } from "./types.ts";

function layer(bundle: RetouchBundle, name: string): Float32Array {
  const found = bundle.layers.get(name);
  if (!found) throw new Error(`Retouch bundle is missing layer "${name}".`);
  return found.data;
}

/** GLSL step(): 1 when x >= edge, else 0. */
function step(edge: number, x: number): number {
  return x >= edge ? 1 : 0;
}

/** w = s.strength * spotFeather * step(1 - s.sensitivity, spotScore); out = lerp(B, healed, w). */
export const blemishTool: RetouchToolDef = {
  code: "PIMPLE_BLEMISH_REMOVAL",
  sliderKeys: ["strength", "sensitivity", "sharpen"],
  labels: { strength: "Strength", sensitivity: "Sensitivity", sharpen: "Sharpen" },
  compositeCpu(bundle, sliders, out) {
    const base = layer(bundle, "base");
    const healed = layer(bundle, "healed");
    const score = layer(bundle, "spotScore");
    const spotFeather = layer(bundle, "spotFeather");
    const { strength = 0, sensitivity = 0, sharpen = 0 } = sliders;
    for (let p = 0; p < score.length; p += 1) {
      const i = p * 3;
      const gate = step(1 - sensitivity, score[p]);
      const weight = strength * spotFeather[p] * gate;
      for (let c = 0; c < 3; c += 1) out[i + c] = base[i + c] + (healed[i + c] - base[i + c]) * weight;
    }
    applyFinish(bundle, sharpen, out);
  },
  // Line-for-line transliteration of compositeCpu above (finish pass lives in glsl.ts).
  fragment: `
vec3 composite(ivec2 p) {
  vec3 base = fetch3(t_base, p);
  vec3 healed = fetch3(t_healed, p);
  float score = fetch1(t_spotScore, p);
  float spotFeather = fetch1(t_spotFeather, p);
  float gate = step(1.0 - u_sensitivity, score);
  float weight = u_strength * spotFeather * gate;
  return base + (healed - base) * weight;
}
`,
};
