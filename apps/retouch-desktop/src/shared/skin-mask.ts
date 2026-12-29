/**
 * Skin Mask: the settings and the CPU mirror of the shader's maths. The settings live under their own key
 * `skinMask` of a photo's settings, outside the versioned retouch settings, so the export format does not change.
 * Every implementation (Python engine, this file, the canvas shader, Studio) uses these same formulas.
 */

export type Coverage = "face" | "all";
export type SkinLook = "overlay" | "mask";

export interface SkinMaskSettings {
  coverage: Coverage;
  /** An integer 0..100. */
  sensitivity: number;
  edgeRefine: boolean;
}

export const DEFAULT_SKIN_MASK: SkinMaskSettings = { coverage: "all", sensitivity: 75, edgeRefine: true };

export const SKIN_SOFTNESS = 0.08;
export const SKIN_LUMA = [0.299, 0.587, 0.114] as const;

/** The words the window shows, exactly (the apostrophe is ’). */
export const SKIN_WORDS = {
  section: "Skin Mask",
  coverage: "Coverage",
  faceOnly: "Face only",
  allSkin: "All skin",
  sensitivity: "Sensitivity",
  edgeRefine: "Edge refine",
  overlay: "Overlay",
  mask: "Mask",
  save: "Save mask…",
  finding: "Finding skin…",
  noFace: "No face found in this photo.",
  saving: "Saving mask…",
  saved: "Mask saved.",
  failed: (reason: string) => `Couldn’t save the mask: ${reason}`,
} as const;

/** Settings from anything stored. Never throws: each field that is wrong falls back to its default on its own. */
export function parseSkinMask(value: unknown): SkinMaskSettings {
  const d = DEFAULT_SKIN_MASK;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { ...d };
  const v = value as Record<string, unknown>;
  const coverage: Coverage = v.coverage === "face" || v.coverage === "all" ? v.coverage : d.coverage;
  const s = v.sensitivity;
  const sensitivity = typeof s === "number" && Number.isFinite(s) ? Math.min(100, Math.max(0, Math.round(s))) : d.sensitivity;
  const edgeRefine = typeof v.edgeRefine === "boolean" ? v.edgeRefine : d.edgeRefine;
  return { coverage, sensitivity, edgeRefine };
}

/** The score channel: 0 face only, 1 all skin, 2 face only refined, 3 all skin refined. */
export function skinChannel(s: SkinMaskSettings): 0 | 1 | 2 | 3 {
  return ((s.coverage === "all" ? 1 : 0) + (s.edgeRefine ? 2 : 0)) as 0 | 1 | 2 | 3;
}

function smoothstep(a: number, b: number, x: number): number {
  const y = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return y * y * (3 - 2 * y);
}

/** The mask of one pixel from its score, its cut (0..1) and the sensitivity (0..100). */
export function skinMaskValue(score: number, cut: number, sensitivity: number): number {
  const t = 1 + SKIN_SOFTNESS - sensitivity / 100;
  return smoothstep(t - SKIN_SOFTNESS, t + SKIN_SOFTNESS, score) * (1 - cut);
}

/** What one pixel looks like: `base` is the unedited colour (0..1). */
export function skinViewPixel(base: readonly [number, number, number], mask: number, look: SkinLook): [number, number, number] {
  if (look === "mask") return [mask, mask, mask];
  const grey = SKIN_LUMA[0] * base[0] + SKIN_LUMA[1] * base[1] + SKIN_LUMA[2] * base[2];
  const red = [base[0] * 0.35 + 0.65, base[1] * 0.35, base[2] * 0.35];
  return [red[0]! + (grey - red[0]!) * mask, red[1]! + (grey - red[1]!) * mask, red[2]! + (grey - red[2]!) * mask];
}
