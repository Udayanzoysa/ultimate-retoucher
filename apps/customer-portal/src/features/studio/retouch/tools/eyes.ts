import type { RetouchBundle } from "../bundle.ts";
import { applyFinish } from "../finish.ts";
import type { RetouchToolDef } from "./types.ts";

function layer(bundle: RetouchBundle, name: string): Float32Array {
  const found = bundle.layers.get(name);
  if (!found) throw new Error(`Retouch bundle is missing layer "${name}".`);
  return found.data;
}

/**
 * One eye tool: out = base + strength * change, where `change` is the 3-channel layer the server pasted at the asked size.
 * Inside an eye box the renderer draws eyesBase + strength * term from the full-resolution atlases instead.
 */
export function eyeTool(code: string, change: string, term: string): RetouchToolDef {
  return {
    code,
    sliderKeys: ["strength"],
    labels: { strength: "Strength" },
    eyes: { term, slider: "strength" },
    compositeCpu(bundle, sliders, out) {
      const base = layer(bundle, "base");
      const delta = layer(bundle, change);
      const { strength = 0 } = sliders;
      for (let i = 0; i < out.length; i += 1) out[i] = base[i] + strength * delta[i];
      applyFinish(bundle, 0, out);
    },
    // Line-for-line transliteration of compositeCpu above (the clamp lives in glsl.ts).
    fragment: `
vec3 composite(ivec2 p) {
  return fetch3(t_base, p) + u_strength * fetch3(t_${change}, p);
}
`,
  };
}
