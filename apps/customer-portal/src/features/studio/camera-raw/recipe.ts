import { developRawCode, type EditingJob } from "../api.ts";

/** The Camera RAW recipe as the PC app and the server's engine take it, and the settings a develop job carries. */

export type WbMode = "asShot" | "auto" | "daylight";

export interface RawRecipe { v: 1; profile: string; wb: { mode: WbMode; warmth: number; tint: number }; exposure: number }

export type OutputSpace = "srgb" | "adobe-rgb" | "prophoto";

export const OUTPUT_OPTIONS: { value: OutputSpace; label: string }[] = [
  { value: "srgb", label: "sRGB" },
  { value: "adobe-rgb", label: "Adobe RGB" },
  { value: "prophoto", label: "ProPhoto RGB" },
];

/** The engine's default recipe. */
export const DEFAULT_RECIPE: RawRecipe = { v: 1, profile: "neutral", wb: { mode: "asShot", warmth: 0, tint: 0 }, exposure: 0 };

export interface DevelopParams { recipe: RawRecipe; output: { colourSpace: OutputSpace } }

export function developParams(recipe: RawRecipe, output: OutputSpace): DevelopParams {
  return { recipe, output: { colourSpace: output } };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isSlider = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= -100 && value <= 100;

function parseRecipe(value: unknown): RawRecipe | null {
  if (!isObject(value) || value.v !== 1 || typeof value.profile !== "string" || !value.profile) return null;
  const { wb, exposure } = value;
  if (!isObject(wb) || (wb.mode !== "asShot" && wb.mode !== "auto" && wb.mode !== "daylight")) return null;
  if (!isSlider(wb.warmth) || !isSlider(wb.tint)) return null;
  if (typeof exposure !== "number" || !Number.isFinite(exposure) || Math.abs(exposure) > 2) return null;
  return {
    v: 1,
    profile: value.profile,
    wb: { mode: wb.mode, warmth: wb.warmth, tint: wb.tint },
    exposure: Math.round(exposure * 10) / 10 + 0,
  };
}

/** A develop job's settings when they parse, else null (any other job, or a develop job with broken settings). */
export function recipeOf(job: EditingJob | undefined): DevelopParams | null {
  if (!job || job.operationCode !== developRawCode || !isObject(job.params)) return null;
  const params: Record<string, unknown> = job.params;
  const recipe = parseRecipe(params.recipe);
  const output = params.output;
  if (!recipe || !isObject(output)) return null;
  const space = OUTPUT_OPTIONS.find((option) => option.value === output.colourSpace)?.value;
  return space ? developParams(recipe, space) : null;
}

/** Same settings on the same photo give the same text; used to tell a develop that is already asked for. */
export function developFingerprint(params: DevelopParams, imageId: string): string {
  const { recipe, output } = params;
  return JSON.stringify([
    imageId, recipe.v, recipe.profile, recipe.wb.mode, recipe.wb.warmth, recipe.wb.tint, Math.round(recipe.exposure * 10), output.colourSpace,
  ]);
}

export function exposureLabel(exposure: number): string {
  const tenths = Math.round(exposure * 10);
  if (tenths === 0) return "0.0 EV";
  return `${tenths > 0 ? "+" : "\u2212"}${(Math.abs(tenths) / 10).toFixed(1)} EV`;
}

/** The model when it already begins with the make's first word ("Canon EOS R6"), else make and model; the make alone when the model is empty; "Unknown camera" when both are. */
export function cameraName(camera: { make: string; model: string }): string {
  const make = camera.make.trim();
  const model = camera.model.trim();
  if (!make && !model) return "Unknown camera";
  if (!model) return make;
  if (!make) return model;
  const first = make.split(/\s+/)[0]!.toLowerCase();
  return model.toLowerCase().startsWith(first) ? model : `${make} ${model}`;
}

/** The profile's name, or its id when the list does not have it. */
export function profileName(profiles: readonly { id: string; name: string }[], id: string): string {
  return profiles.find((profile) => profile.id === id)?.name ?? id;
}

export const SECTION_WORDS = {
  section: "Camera RAW",
  profile: "Profile",
  noProfile: "No matching profile for this camera yet. Neutral is used.",
  whiteBalance: "White balance", // colour-ok: a label, not a colour
  asShot: "As shot",
  auto: "Auto",
  daylight: "Daylight",
  warmth: "Warmth",
  tint: "Tint",
  exposure: "Exposure",
  output: "Output profile",
  reset: "Reset",
  developing: "Developing…",
  neutral: "Neutral",
  cameraJpeg: "Camera JPEG",
  lightroom: "You can export a 16-bit TIFF from Lightroom and upload that instead.",
} as const;
