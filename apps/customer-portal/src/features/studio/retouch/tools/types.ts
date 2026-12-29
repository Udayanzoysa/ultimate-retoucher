import type { RetouchBundle } from "../bundle.ts";

export type ChoiceKind = "switch" | "select" | "view";
export interface ChoiceDef { kind: ChoiceKind; words: readonly [off: string, on: string] }

export interface RetouchToolDef {
  code: string;
  sliderKeys: string[];
  labels: Record<string, string>;
  /** Keys that are a choice of two instead of a slider: the kind of control and the words for 0 and for 100. A value of 50 or more is the second option. */
  choices?: Record<string, ChoiceDef>;
  /** "mask": the job saves a mask of the original photo, not a new version of it. */
  output?: "mask";
  /** Inside an eye box the renderer draws `eyesBase + u_<slider> × <term>` from the atlases. */
  eyes?: { term: string; slider: string };
  /** Sliders are 0..1. `out` is RGB, length width * height * 3. Reads the base image from the bundle's "base" layer. */
  compositeCpu(bundle: RetouchBundle, sliders: Record<string, number>, out: Float32Array): void;
  /** GLSL ES 3.00 body (filled in by the renderer task). */
  fragment: string;
}
