import type { RetouchBundle } from "../bundle.ts";
import type { RetouchToolDef } from "./types.ts";

// The same maths as the PC app and the server (desktop/ur_engine/skin_mask.py): change all of them together.
const SOFTNESS = 0.08;

function layer(bundle: RetouchBundle, name: string): Float32Array {
  const found = bundle.layers.get(name);
  if (!found) throw new Error(`Retouch bundle is missing layer "${name}".`);
  return found.data;
}

/** The mask of one pixel (0..1) from its score and cut (0..1) and the sensitivity (0..100). */
export function skinMaskValue(score: number, cut: number, sensitivity: number): number {
  const t = 1 + SOFTNESS - sensitivity / 100;
  const y = Math.min(1, Math.max(0, (score - (t - SOFTNESS)) / (2 * SOFTNESS)));
  return y * y * (3 - 2 * y) * (1 - cut);
}

/**
 * Where the skin is, drawn over the unedited photo: Overlay shows skin in grey and the rest in red, Mask shows the mask
 * itself. The `score` layer has four channels: face only, all skin, and both again with refined edges.
 */
export const skinMaskTool: RetouchToolDef = {
  code: "SKIN_MASK",
  sliderKeys: ["sensitivity", "coverage", "edgeRefine", "look"],
  labels: { sensitivity: "Sensitivity", coverage: "Coverage", edgeRefine: "Edge refine", look: "View" },
  choices: {
    coverage: { kind: "select", words: ["Face only", "All skin"] },
    edgeRefine: { kind: "switch", words: ["Off", "On"] },
    look: { kind: "view", words: ["Overlay", "Mask"] },
  },
  output: "mask",
  compositeCpu(bundle, sliders, out) {
    const base = layer(bundle, "base");
    const score = layer(bundle, "score");
    const cut = layer(bundle, "cut");
    const { sensitivity = 0, coverage = 0, edgeRefine = 0, look = 0 } = sliders;
    const channel = (coverage >= 0.5 ? 1 : 0) + (edgeRefine >= 0.5 ? 2 : 0);
    for (let p = 0; p < cut.length; p += 1) {
      const i = p * 3;
      const mask = skinMaskValue(score[p * 4 + channel], cut[p], sensitivity * 100);
      const grey = 0.299 * base[i] + 0.587 * base[i + 1] + 0.114 * base[i + 2];
      for (let c = 0; c < 3; c += 1) {
        const red = base[i + c] * 0.35 + (c === 0 ? 0.65 : 0);
        out[i + c] = look >= 0.5 ? mask : red + (grey - red) * mask;
      }
    }
  },
  // The same as skinMaskValue and compositeCpu above; there is nothing to sharpen, so glsl.ts only clamps the result.
  fragment: `
vec3 composite(ivec2 p) {
  int channel = (u_coverage >= 0.5 ? 1 : 0) + (u_edgeRefine >= 0.5 ? 2 : 0);
  float score = texelFetch(t_score, p, 0)[channel];
  float t = 1.0 + ${SOFTNESS} - u_sensitivity;
  float mask = smoothstep(t - ${SOFTNESS}, t + ${SOFTNESS}, score) * (1.0 - fetch1(t_cut, p));
  if (u_look >= 0.5) return vec3(mask);
  vec3 base = fetch3(t_base, p);
  return mix(base * 0.35 + vec3(0.65, 0.0, 0.0), vec3(luma(base)), mask);
}
`,
};
