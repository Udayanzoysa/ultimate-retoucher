import type { HealSpot, RetouchParams } from "../api.ts";

export type RetouchStep = "marking" | "live" | "closed";

/**
 * Which live-retouch view the canvas shows. A tool that needs marks (Fabric) shows its marking step first; the live
 * panel, which fetches the layers for the marks, opens only when the marking step is closed and marks exist.
 * A tool that needs a reference image (Reference Colour Matching) opens its panel only once a reference exists.
 */
export function retouchStep({ needsMarks, marking, live, marks, needsReference = false, hasReference = false }: {
  needsMarks: boolean;
  marking: boolean;
  live: boolean;
  marks: readonly HealSpot[];
  needsReference?: boolean;
  hasReference?: boolean;
}): RetouchStep {
  if (needsMarks && marking) return "marking";
  if (live && (!needsMarks || marks.length > 0) && (!needsReference || hasReference)) return "live";
  return "closed";
}

/** Job params for Apply: the sliders that differ from the defaults, plus the marks for a tool that needs them. */
export function applyParams(sliders: Record<string, number>, marks: HealSpot[], needsMarks: boolean): RetouchParams {
  return needsMarks ? { ...sliders, spots: marks } : { ...sliders };
}
