import { sameRecipe, type RawRecipe } from "../shared/raw.ts";

/** Approximate an exposure, contrast or saturation move on the ready screen copy. The engine still owns the final pixels. */
export function rawPreviewFilter(base: RawRecipe, next: RawRecipe): string | undefined {
  if (base.v !== 2 || next.v !== 2 || sameRecipe(base, next)) return undefined;
  const saturation = (recipe: typeof base) => recipe.color?.saturation ?? 0;
  const withoutPreviewControls = (recipe: typeof base) => ({
    ...recipe, light: { ...recipe.light, exposure: 0, contrast: 0 }, color: undefined,
  });
  if (!sameRecipe(withoutPreviewControls(base), withoutPreviewControls(next))) return undefined;
  const exposure = 2 ** ((next.light.exposure - base.light.exposure) / 2.2);
  const contrast = 1 + (next.light.contrast - base.light.contrast) / 180;
  const chroma = (100 + saturation(next)) / Math.max(1, 100 + saturation(base));
  return `brightness(${exposure.toFixed(3)}) contrast(${Math.max(0, contrast).toFixed(3)}) saturate(${Math.min(4, chroma).toFixed(3)})`;
}
