import type { RetouchBundle } from "./bundle.ts";

/** Finish pass, mirroring backend finish(): out += sharpen * sharpenBand * (1 - 0.7 M), then clamp to [0, 1]. */
export function applyFinish(bundle: RetouchBundle, sharpen: number, out: Float32Array): void {
  const band = bundle.layers.get("sharpenBand")?.data;
  const mask = bundle.layers.get("skinMask")?.data;
  const pixels = out.length / 3;
  for (let p = 0; p < pixels; p += 1) {
    const weight = mask ? 1 - 0.7 * mask[p] : 1;
    for (let c = 0; c < 3; c += 1) {
      const i = p * 3 + c;
      let value = out[i];
      if (band) value += sharpen * band[i] * weight;
      out[i] = value < 0 ? 0 : value > 1 ? 1 : value;
    }
  }
}
