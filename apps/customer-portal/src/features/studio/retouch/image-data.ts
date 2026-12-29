/**
 * Converts a float RGB composite (sRGB 0..1, row-major, length width * height * 3) to 8-bit RGBA
 * for `ImageData`. Values are clamped to [0, 1] (NaN becomes 0) and rounded half up; alpha is 255.
 * Pure: safe to import from tests and workers.
 */
export function toImageData(out: Float32Array, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const pixels = width * height;
  if (out.length !== pixels * 3) throw new Error(`toImageData: got ${out.length} values, expected ${pixels * 3}.`);
  const rgba = new Uint8ClampedArray(pixels * 4);
  for (let p = 0; p < pixels; p += 1) {
    for (let c = 0; c < 3; c += 1) {
      const value = out[p * 3 + c];
      const clamped = value > 0 ? (value < 1 ? value : 1) : 0;
      rgba[p * 4 + c] = Math.round(clamped * 255);
    }
    rgba[p * 4 + 3] = 255;
  }
  return rgba;
}

/** Converts 0..100 slider values to the 0..1 values the composites take. Missing keys are 0; `sharpen` is always included. */
export function toUnitSliders(sliders: Record<string, number>, keys: readonly string[]): Record<string, number> {
  const unit: Record<string, number> = {};
  for (const key of new Set([...keys, "sharpen"])) {
    const value = Number(sliders[key] ?? 0);
    unit[key] = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) / 100 : 0;
  }
  return unit;
}
