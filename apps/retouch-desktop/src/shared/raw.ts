/**
 * Camera RAW: the development recipe (version 1 of older apps, version 2 of today), the settings kept with a RAW photo,
 * what the controls show of them, and the words the window shows. The recipe is checked by the engine too
 * (`check_recipe`); `parseRecipe` here applies the same rules and never falls back.
 */

import { parseCurve, sameCurve, type ToneCurve } from "./raw-curve.ts";
import { parseStageC, sameStageC, stageCGroups, type StageC } from "./raw-stage-c.ts";
import { parseStageBColor, sameStageBColor, stageBColorGroups, type StageBColor } from "./raw-stage-b-color.ts";

export type WbModeV1 = "asShot" | "auto" | "daylight";
export type WbPreset = "daylight" | "cloudy" | "shade" | "tungsten" | "fluorescent" | "flash";
export type WbMode = "asShot" | "auto" | WbPreset | "custom";
/** A white balance in numbers: Kelvin, and tint with plus toward magenta. */
export interface WbValue { temp: number; tint: number }
/** Where the Kelvin comes from: the camera's own matrix, one rebuilt from a DNG, or a generic one. */
export type WbSource = "camera" | "dng" | "generic";
export interface RawWb extends WbValue { source: WbSource }
export interface RawLight { exposure: number; contrast: number; highlights: number; shadows: number; whites: number; blacks: number }

export interface RawRecipeV1 { v: 1; profile: string; wb: { mode: WbModeV1; warmth: number; tint: number }; exposure: number }
export type WhiteBalance = { mode: Exclude<WbMode, "custom"> } | { mode: "custom"; temp: number; tint: number };
export interface RawRecipeV2 extends StageC, StageBColor {
  v: 2; profile: string; wb: WhiteBalance; light: RawLight; color?: { saturation: number }; curve?: ToneCurve;
}
export type RawRecipe = RawRecipeV1 | RawRecipeV2;

/** The default of app 0.8.0 and older. */
export const DEFAULT_RECIPE_V1: RawRecipeV1 = { v: 1, profile: "neutral", wb: { mode: "asShot", warmth: 0, tint: 0 }, exposure: 0 };
export const DEFAULT_RECIPE_V2: RawRecipeV2 = {
  v: 2, profile: "neutral", wb: { mode: "asShot" }, light: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0 },
};
/** What a new import starts with, and what Reset all stores. */
export const DEFAULT_RECIPE = DEFAULT_RECIPE_V2;

/** The presets of the white-balance list; the engine has the same table. */
export const WB_PRESETS: Readonly<Record<WbPreset, Readonly<WbValue>>> = {
  daylight: { temp: 5500, tint: 10 }, cloudy: { temp: 6500, tint: 10 }, shade: { temp: 7500, tint: 10 },
  tungsten: { temp: 2850, tint: 0 }, fluorescent: { temp: 3800, tint: 21 }, flash: { temp: 5500, tint: 0 },
};

/** The six Light controls, in the order of the panel. */
export const LIGHT_KEYS = ["exposure", "contrast", "highlights", "shadows", "whites", "blacks"] as const;
export type ControlKey = keyof RawLight | keyof WbValue | "saturation";
const TONE = { min: -100, max: 100, decimals: 0 } as const;
/** The range of every control and how many decimals its numbers have. */
export const RAW_LIMITS: Readonly<Record<ControlKey, { min: number; max: number; decimals: 0 | 2 }>> = {
  exposure: { min: -5, max: 5, decimals: 2 }, contrast: TONE, highlights: TONE, shadows: TONE, whites: TONE, blacks: TONE, saturation: TONE,
  temp: { min: 2000, max: 50000, decimals: 0 }, tint: { min: -150, max: 150, decimals: 0 },
};
/** The value kept in its control's range and rounded to its step, never -0. */
export function rawValue(control: ControlKey, value: number): number {
  const { min, max, decimals } = RAW_LIMITS[control];
  const factor = 10 ** decimals;
  return Math.round(Math.min(max, Math.max(min, value)) * factor) / factor + 0;
}

export type RawState = "provisional" | "developing" | "ready" | "failed";
export interface RawCamera { make: string; model: string }
export interface RawProfile { id: string; name: string }

export interface RawSettings {
  recipe: RawRecipe;
  recipeKey: string | null;
  camera: RawCamera;
  profiles: RawProfile[];
  state: RawState;
  message: string | null;
  /** The white balance in use as the engine reported it for this recipe (null: not known yet). */
  wb: RawWb | null;
  /** The camera's own white balance (null: not known yet). */
  asShot: WbValue | null;
  /** For a version 1 recipe: the version 2 exposure that gives the same picture (null: not known yet). */
  upgradeExposure: number | null;
  /** The recipe's profile is not there for this camera, so the engine used Neutral. */
  profileFallback: boolean;
  opticsStatus?: string;
  /** The version 1 recipe that the first version 2 edit replaced. */
  v1: RawRecipeV1 | null;
  /** Worked out when read, never believed from storage: a recipe is stored that this version can't read; `recipe` is only a stand-in. */
  newer: boolean;
}

/** What is known of a RAW photo before the engine has developed it. */
export const NOTHING_REPORTED: Pick<RawSettings, "wb" | "asShot" | "upgradeExposure" | "profileFallback" | "v1" | "newer"> =
  { wb: null, asShot: null, upgradeExposure: null, profileFallback: false, v1: null, newer: false };

/** A recipe frozen on an export row: the key is null when the photo had no development yet. */
export interface FrozenRaw { recipe: RawRecipe; recipeKey: string | null }

/** The words the window shows, exactly (the apostrophe is ’, the ellipsis …, the minus sign − U+2212). */
export const RAW_WORDS = {
  section: "Camera RAW",
  profile: "Profile",
  noProfile: "No matching profile for this camera yet. Neutral is used.",
  profileMissing: "This photo’s saved profile is not available for this camera. Neutral is used.",
  light: "Light",
  exposure: "Exposure",
  contrast: "Contrast",
  highlights: "Highlights",
  shadows: "Shadows",
  whites: "Whites",
  blacks: "Blacks",
  colour: "Colour",
  colorAdjustments: "Colour adjustments",
  saturation: "Saturation",
  whiteBalance: "White balance",
  asShot: "As shot",
  auto: "Auto",
  daylight: "Daylight",
  cloudy: "Cloudy",
  shade: "Shade",
  tungsten: "Tungsten",
  fluorescent: "Fluorescent",
  flash: "Flash",
  custom: "Custom",
  generic: "Temperature is approximate for this camera.",
  temperature: "Temperature",
  tint: "Tint",
  pickPoint: "Pick a neutral point",
  pickLine: "Click a neutral grey or white area in the photo.",
  pickReading: "Reading…",
  reset: "Reset",
  resetAll: "Reset all",
  unknown: "—",
  newer: "This photo’s Camera RAW settings were made by a newer version of Ultimate Retoucher.",
  newerNote: "This photo’s Camera RAW settings were made by a newer version of Ultimate Retoucher. Reset all to start again with this version.",
  developing: "Developing…",
  neutral: "Neutral",
  unknownCamera: "Unknown camera",
  tryAgain: "Try again",
  developFailed: "Develop failed",
} as const;

export const PROFILE_ID = /^[a-z0-9-]{1,60}$/;
export const RECIPE_KEY = /^[0-9a-f]{16}$/;

const WB_MODES_V1: readonly string[] = ["asShot", "auto", "daylight"];
/** The version 2 modes that have no numbers of their own. */
const WB_MODES: readonly string[] = ["asShot", "auto", ...Object.keys(WB_PRESETS)];
const WB_SOURCES: readonly string[] = ["camera", "dng", "generic"];
const STATES: readonly string[] = ["provisional", "developing", "ready", "failed"];

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const sameKeys = (o: Record<string, unknown>, keys: readonly string[]) => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((key) => own.includes(key));
};
const isProfile = (value: unknown): value is string => typeof value === "string" && PROFILE_ID.test(value);
const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
/** The number when it is within ±limit and a multiple of 1/factor (within 1e-9), rounded and without -0; else null. */
function stops(value: unknown, limit: number, factor: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > limit) return null;
  const steps = Math.round(value * factor);
  return Math.abs(value * factor - steps) >= 1e-9 ? null : steps / factor + 0;
}

function parseV1(value: Record<string, unknown>): RawRecipeV1 | null {
  if (!sameKeys(value, ["v", "profile", "wb", "exposure"])) return null;
  const { profile, wb } = value;
  const exposure = stops(value.exposure, 2, 10);
  if (!isProfile(profile) || exposure === null || !isObject(wb) || !sameKeys(wb, ["mode", "warmth", "tint"])) return null;
  if (typeof wb.mode !== "string" || !WB_MODES_V1.includes(wb.mode) || !isWhole(wb.warmth, -100, 100) || !isWhole(wb.tint, -100, 100)) return null;
  return { v: 1, profile, wb: { mode: wb.mode as WbModeV1, warmth: wb.warmth, tint: wb.tint }, exposure };
}

function parseWhiteBalance(wb: unknown): WhiteBalance | null {
  if (!isObject(wb) || typeof wb.mode !== "string") return null;
  if (wb.mode !== "custom") return sameKeys(wb, ["mode"]) && WB_MODES.includes(wb.mode) ? { mode: wb.mode as Exclude<WbMode, "custom"> } : null;
  const numbers = sameKeys(wb, ["mode", "temp", "tint"]) ? parseWbValue(wb) : null;
  return numbers && { mode: "custom", ...numbers };
}

function parseV2(value: Record<string, unknown>): RawRecipeV2 | null {
  const hasColor = Object.hasOwn(value, "color");
  const hasCurve = Object.hasOwn(value, "curve");
  const stageC = parseStageC(value);
  const stageB = parseStageBColor(value);
  const optionalKeys = ["color", "curve", ...stageCGroups, ...stageBColorGroups].filter((key) => Object.hasOwn(value, key));
  if (!stageC || !stageB || !sameKeys(value, ["v", "profile", "wb", "light", ...optionalKeys])) return null;
  const { profile, light } = value;
  const wb = parseWhiteBalance(value.wb);
  if (!isProfile(profile) || !wb || !isObject(light) || !sameKeys(light, LIGHT_KEYS)) return null;
  const exposure = stops(light.exposure, 5, 100);
  if (exposure === null || !LIGHT_KEYS.every((key) => key === "exposure" || isWhole(light[key], -100, 100))) return null;
  const tones = light as unknown as RawLight;
  const whole = Object.fromEntries(LIGHT_KEYS.map((key) => [key, tones[key] + 0])) as unknown as RawLight;
  const recipe: RawRecipeV2 = { v: 2, profile, wb, light: { ...whole, exposure }, ...stageC, ...stageB };
  if (hasColor) {
    const { color } = value;
    if (!isObject(color) || !sameKeys(color, ["saturation"]) || !isWhole(color.saturation, -100, 100)) return null;
    if (color.saturation !== 0) recipe.color = { saturation: color.saturation };
  }
  if (hasCurve) {
    const curve = parseCurve(value.curve);
    if (!curve) return null;
    if (!sameCurve(curve)) recipe.curve = curve;
  }
  return recipe;
}

/**
 * The recipe as the engine checks it, in its canonical form, or null. Both versions: exactly their own fields, a profile
 * id, whole numbers in range, an exposure that is a multiple of 0.1 (version 1) or 0.01 (version 2). Nothing falls back.
 */
export function parseRecipe(value: unknown): RawRecipe | null {
  if (!isObject(value)) return null;
  return value.v === 1 ? parseV1(value) : value.v === 2 ? parseV2(value) : null;
}

/** Kelvin and tint in range, else null. Other fields are left out. */
export function parseWbValue(value: unknown): WbValue | null {
  if (!isObject(value)) return null;
  const { temp, tint } = value;
  return isWhole(temp, 2000, 50000) && isWhole(tint, -150, 150) ? { temp, tint: tint + 0 } : null;
}

/** The white balance a develop reports, else null. */
export function parseWb(value: unknown): RawWb | null {
  const numbers = parseWbValue(value);
  const source = (value as { source?: unknown } | null)?.source;
  return numbers && typeof source === "string" && WB_SOURCES.includes(source) ? { ...numbers, source: source as WbSource } : null;
}

/** The matching exposure a develop reports for a version 1 recipe, else null. */
export const parseUpgradeExposure = (value: unknown): number | null => stops(value, 5, 100);

/**
 * The stored settings, or null when `value` is not an object. Without a stored recipe the default stands in, with key
 * null. A stored recipe this version can't read gives `newer`: the default is then only a stand-in, and the state says
 * ready, so nothing waits for a develop that is never asked. A broken state is "developing"; wrong profiles and wrong
 * numbers are left out.
 */
export function parseRaw(value: unknown): RawSettings | null {
  if (!isObject(value)) return null;
  const parsed = parseRecipe(value.recipe);
  const newer = !parsed && value.recipe !== undefined && value.recipe !== null;
  const key = value.recipeKey;
  const camera = isObject(value.camera) ? value.camera : {};
  const profiles: RawProfile[] = [];
  if (Array.isArray(value.profiles)) {
    for (const item of value.profiles) {
      if (isObject(item) && typeof item.id === "string" && typeof item.name === "string") profiles.push({ id: item.id, name: item.name });
    }
  }
  const state = typeof value.state === "string" && STATES.includes(value.state) ? (value.state as RawState) : "developing";
  return {
    recipe: parsed ?? structuredClone(DEFAULT_RECIPE),
    recipeKey: parsed && typeof key === "string" && RECIPE_KEY.test(key) ? key : null,
    camera: { make: typeof camera.make === "string" ? camera.make : "", model: typeof camera.model === "string" ? camera.model : "" },
    profiles, state: newer ? "ready" : state, message: !newer && typeof value.message === "string" ? value.message : null,
    wb: parsed ? parseWb(value.wb) : null,
    asShot: newer ? null : parseWbValue(value.asShot),
    upgradeExposure: parsed?.v === 1 ? parseUpgradeExposure(value.upgradeExposure) : null,
    profileFallback: parsed !== null && value.profileFallback === true,
    ...(parsed?.v === 2 && parsed.optics?.correction && typeof value.opticsStatus === "string" ? { opticsStatus: value.opticsStatus } : {}),
    v1: isObject(value.v1) && value.v1.v === 1 ? parseV1(value.v1) : null,
    newer,
  };
}

const sameLight = (a: RawLight, b: RawLight) => LIGHT_KEYS.every((key) => a[key] === b[key]);

/** The version 1 white balance that version 2 has too, As shot or Auto with nothing added; else null (LibRaw's daylight is not the preset). */
const plainMode = (wb: RawRecipeV1["wb"]): "asShot" | "auto" | null => (wb.mode !== "daylight" && wb.warmth === 0 && wb.tint === 0 ? wb.mode : null);

/** Whether two recipes have the same white balance, so the Kelvin reported for one is right for the other. */
export function sameWhiteBalance(a: RawRecipe, b: RawRecipe): boolean {
  if (a.v === 1 && b.v === 1) return a.wb.mode === b.wb.mode && a.wb.warmth === b.wb.warmth && a.wb.tint === b.wb.tint;
  if (a.v === 1) return plainMode(a.wb) === b.wb.mode;
  if (b.v === 1) return a.wb.mode === plainMode(b.wb);
  if (a.wb.mode === "custom" && b.wb.mode === "custom") return a.wb.temp === b.wb.temp && a.wb.tint === b.wb.tint;
  return a.wb.mode === b.wb.mode;
}

/** Whether two recipes are of one version and the same in every field. */
export function sameRecipe(a: RawRecipe, b: RawRecipe): boolean {
  if (a.profile !== b.profile || !sameWhiteBalance(a, b)) return false;
  return a.v === 1 ? b.v === 1 && a.exposure === b.exposure :
    b.v === 2 && sameLight(a.light, b.light) && (a.color?.saturation ?? 0) === (b.color?.saturation ?? 0)
    && sameCurve(a.curve, b.curve) && sameStageC(a, b) && sameStageBColor(a, b);
}

/**
 * The version 2 recipe that looks like a version 1 one, from what the engine reported about it: the matching exposure,
 * and its Kelvin and tint when version 2 has no word for its white balance. Null while a report it needs is missing.
 */
export function upgradeRecipe(v1: RawRecipeV1, wb: WbValue | null, exposure: number | null): RawRecipeV2 | null {
  const mode = plainMode(v1.wb);
  const balance: WhiteBalance | null = mode ? { mode } : wb && { mode: "custom", temp: wb.temp, tint: wb.tint };
  return exposure === null || !balance ? null : { v: 2, profile: v1.profile, wb: balance, light: { ...DEFAULT_RECIPE.light, exposure } };
}

/** What the controls show. `temp` and `tint` are null while they are not known. */
export interface PanelModel {
  /** Only Reset all works yet: a version 1 photo without the engine's numbers, or a recipe this version can't read. */
  waiting: boolean;
  profile: string;
  mode: WbMode;
  temp: number | null;
  tint: number | null;
  light: RawLight;
  saturation: number;
  curve?: ToneCurve;
  stageC?: StageC;
  stageB?: StageBColor;
}

/** What the controls show for these settings. */
export function panelModel(settings: Pick<RawSettings, "recipe" | "wb" | "asShot" | "upgradeExposure" | "newer">): PanelModel {
  const { recipe, wb, asShot, upgradeExposure, newer } = settings;
  const shown = recipe.v === 2 ? recipe : upgradeRecipe(recipe, wb, upgradeExposure);
  if (!shown || newer) {
    const mode = recipe.v === 2 ? recipe.wb.mode : plainMode(recipe.wb) ?? "custom";
    return { waiting: true, profile: recipe.profile, mode, temp: null, tint: null, light: { ...DEFAULT_RECIPE.light }, saturation: 0 };
  }
  const { mode } = shown.wb;
  const numbers = shown.wb.mode === "custom" ? shown.wb : mode === "asShot" ? asShot : mode === "auto" ? wb : WB_PRESETS[mode as WbPreset];
  const stageC = parseStageC({ ...shown })!;
  const stageB = parseStageBColor({ ...shown })!;
  return { waiting: false, profile: shown.profile, mode, temp: numbers?.temp ?? null, tint: numbers?.tint ?? null,
    light: { ...shown.light }, saturation: shown.color?.saturation ?? 0, ...(shown.curve ? { curve: shown.curve } : {}),
    ...(Object.keys(stageC).length ? { stageC } : {}), ...(Object.keys(stageB).length ? { stageB } : {}) };
}

/** One change of the controls; `wb` is a picked neutral point. */
export type RawChange =
  | { profile: string } | { light: Partial<RawLight> } | { mode: WbMode } | { temp: number } | { tint: number } | { wb: WbValue }
  | { saturation: number }
  | { curve: ToneCurve }
  | { reset: "all" | "light" | "colour" };

/** Which Resets have something to do. What is shown is compared, so an untouched version 1 photo has nothing to reset. */
export function canReset(model: PanelModel): { all: boolean; light: boolean; colour: boolean } {
  const light = !model.waiting && !sameLight(model.light, DEFAULT_RECIPE.light);
  const colour = !model.waiting && model.mode !== "asShot";
  const all = model.waiting || light || colour || model.saturation !== 0 || !!model.curve || !!model.stageC || !!model.stageB
    || model.profile !== DEFAULT_RECIPE.profile;
  return { all, light, colour };
}

/** The recipe after a change, always version 2. Null when it changes nothing that is shown, and while the model waits (but for Reset all). */
export function recipeFromModel(model: PanelModel, change: RawChange): RawRecipeV2 | null {
  if ("reset" in change && !canReset(model)[change.reset]) return null;
  if ("reset" in change && change.reset === "all") return structuredClone(DEFAULT_RECIPE);
  if (model.waiting) return null;
  const next = { ...model, light: { ...model.light } };
  if ("profile" in change) next.profile = change.profile;
  else if ("light" in change) {
    for (const key of LIGHT_KEYS) next.light[key] = rawValue(key, change.light[key] ?? model.light[key]);
  } else if ("saturation" in change) next.saturation = rawValue("saturation", change.saturation);
  else if ("curve" in change) {
    const curve = parseCurve(change.curve);
    if (!curve) return null;
    next.curve = sameCurve(curve) ? undefined : curve;
  } else if ("mode" in change) next.mode = change.mode;
  else if ("reset" in change) {
    if (change.reset === "light") next.light = { ...DEFAULT_RECIPE.light };
    else next.mode = "asShot";
  } else {
    // A number moved: the other one stays as shown. A picked point has both.
    const { temp, tint }: Partial<WbValue> = "wb" in change ? change.wb : change;
    if (temp !== undefined) next.temp = rawValue("temp", temp);
    if (tint !== undefined) next.tint = rawValue("tint", tint);
    if ("wb" in change || next.temp !== model.temp || next.tint !== model.tint) next.mode = "custom";
  }
  const { profile, mode, temp, tint, light, saturation, curve } = next;
  const numbersMoved = mode === "custom" && (temp !== model.temp || tint !== model.tint);
  if (profile === model.profile && mode === model.mode && !numbersMoved && sameLight(light, model.light)
    && saturation === model.saturation && sameCurve(curve, model.curve)) return null;
  const wb = mode !== "custom" ? { mode } : temp === null || tint === null ? null : { mode, temp, tint };
  return wb && { v: 2, profile, wb, light, ...(saturation === 0 ? {} : { color: { saturation } }),
    ...(curve ? { curve } : {}), ...model.stageC, ...model.stageB };
}

/** The model when it already begins with the make's first word ("Canon EOS R6"), else make and model; the make alone when the model is empty; `RAW_WORDS.unknownCamera` when both are. */
export function cameraName(camera: RawCamera): string {
  const make = camera.make.trim();
  const model = camera.model.trim();
  if (!make && !model) return RAW_WORDS.unknownCamera;
  if (!model) return make;
  if (!make) return model;
  const first = make.split(/\s+/)[0]!.toLowerCase();
  return model.toLowerCase().startsWith(first) ? model : `${make} ${model}`;
}
