/**
 * The retouch tools' settings, stored per photo and sent with exports. Nothing here may import Electron.
 * `parseRetouch` and `factors` agree with the engine's `tool_settings.py` (`check_settings`, `factors`).
 */
import { toolEntry } from "./catalogue.ts";

export type ToolId = "heal" | "skinTone" | "dodgeBurn" | "volume" | "fabric" | "eyeVessels" | "eyeBrilliance";
/** The fixed order of the tools. */
export const TOOL_ORDER: readonly ToolId[] = [
  "heal", "skinTone", "dodgeBurn", "volume", "fabric", "eyeVessels", "eyeBrilliance",
];
/** The four tools piece 1 prepares, measures and exports; code that starts Fabric work uses `TOOL_ORDER` once Fabric is built. */
export const PIECE_1_TOOLS: readonly ToolId[] = ["heal", "skinTone", "dodgeBurn", "volume"];
export const TOOL_NAMES = Object.fromEntries(TOOL_ORDER.map((tool) => [tool, toolEntry(tool).name])) as Record<ToolId, string>;

/** A round spot or mark: `[x, y, r]`. x and y are 0..1 of the photo's width − 1 and height − 1, r is a fraction of its shorter side. */
export type Circle = [number, number, number];
export const HAND_SPOTS = 500;
export const HAND_LARGEST = 0.05;
export const FABRIC_MARKS = 64;
export const MARK_SMALLEST = 0.002;
export const MARK_LARGEST = 0.05;
/** The name of a Portrait Volume mask file: 16 lowercase hex digits. */
export const MASK_NAME = /^[0-9a-f]{16}$/;

export type Framing = "auto" | "portrait" | "full";
const FRAMINGS: readonly Framing[] = ["auto", "portrait", "full"];

export type RetouchSettings = {
  v: 2;
  heal: { on: boolean; amount: number; sensitivity: number; evenTone: number; hand: Circle[] };
  skinTone: { on: boolean; amount: number };
  dodgeBurn: { on: boolean; amount: number };
  volume: { on: boolean; amount: number; framing: Framing; mask: string | null };
  fabric: { on: boolean; amount: number; creases: number; colour: number; marks: Circle[] };
  eyeVessels: { on: boolean; amount: number };
  eyeBrilliance: { on: boolean; amount: number };
};

/**
 * What a photo starts with. Heal's Even tone is 0, so Heal alone only heals; the engine's own default (50) is never
 * used, because the app always sends every value. A photo that stored another Even tone keeps it.
 */
export const DEFAULT_RETOUCH: RetouchSettings = {
  v: 2,
  heal: { on: false, amount: 100, sensitivity: 50, evenTone: 0, hand: [] },
  skinTone: { on: false, amount: 100 },
  dodgeBurn: { on: false, amount: 100 },
  volume: { on: false, amount: 100, framing: "auto", mask: null },
  fabric: { on: false, amount: 100, creases: 60, colour: 30, marks: [] },
  eyeVessels: { on: false, amount: 100 },
  eyeBrilliance: { on: false, amount: 100 },
};

/** True with work that lies at a place of the picture: hand spots, marks on clothes, the painted mask. A crop would move the picture under it. */
export const hasPlaces = (settings: RetouchSettings): boolean =>
  settings.heal.hand.length > 0 || settings.fabric.marks.length > 0 || settings.volume.mask !== null;

/** The keys piece 1's settings (version 1) carried, per tool. */
const V1_KEYS: Partial<Record<ToolId, readonly string[]>> = {
  heal: ["on", "amount", "sensitivity", "evenTone"],
  skinTone: ["on", "amount"],
  dodgeBurn: ["on", "amount"],
  volume: ["on", "amount", "framing"],
};

const RANGES: Record<string, readonly [number, number]> = {
  amount: [0, 200], sensitivity: [0, 100], evenTone: [0, 100], creases: [0, 100], colour: [0, 100],
};
/** The tools whose controls have another range than `RANGES`: the eye tools' Strength is 0–100 (ruling R6). */
export const TOOL_RANGES: Partial<Record<ToolId, Record<string, readonly [number, number]>>> = {
  eyeVessels: { amount: [0, 100] },
  eyeBrilliance: { amount: [0, 100] },
};

/** The range of one tool's whole-number control. */
export function rangeOf(tool: ToolId, control: string): readonly [number, number] {
  return TOOL_RANGES[tool]?.[control] ?? RANGES[control]!;
}

const INVALID = "The retouch settings aren’t valid.";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function integerIn(value: unknown, [low, high]: readonly [number, number]): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < low || value > high) throw new Error(INVALID);
  return value;
}

/** A copy of a default value, so results share no lists with `DEFAULT_RETOUCH`. */
const fresh = <T>(value: T): T => structuredClone(value);

/** A list of circles: at most `limit`, each three finite numbers (not booleans), x and y in 0..1, r within its range. */
function checkCircles(value: unknown, limit: number, low: number, high: number, lowOpen: boolean): Circle[] {
  if (!Array.isArray(value) || value.length > limit) throw new Error(INVALID);
  return value.map((circle: unknown): Circle => {
    if (!Array.isArray(circle) || circle.length !== 3) throw new Error(INVALID);
    for (const n of circle) if (typeof n !== "number" || !Number.isFinite(n)) throw new Error(INVALID);
    const [x, y, r] = circle as Circle;
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1) || r > high || (lowOpen ? r <= low : r < low)) throw new Error(INVALID);
    return [x, y, r];
  });
}

/** One tool: exactly `keys`, each of the right kind. Keys of the defaults that `keys` lacks come from the defaults. */
function checkTool(tool: ToolId, value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!isObject(value)) throw new Error(INVALID);
  const given = Object.keys(value);
  if (given.length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) throw new Error(INVALID);
  const out: Record<string, unknown> = {};
  for (const [key, fallback] of Object.entries(DEFAULT_RETOUCH[tool])) {
    if (!keys.includes(key)) {
      out[key] = fresh(fallback);
      continue;
    }
    const item = value[key];
    if (key === "on") {
      if (typeof item !== "boolean") throw new Error(INVALID);
      out[key] = item;
    } else if (key === "framing") {
      if (!FRAMINGS.includes(item as Framing)) throw new Error(INVALID);
      out[key] = item;
    } else if (key === "hand") {
      out[key] = checkCircles(item, HAND_SPOTS, 0, HAND_LARGEST, true);
    } else if (key === "marks") {
      out[key] = checkCircles(item, FABRIC_MARKS, MARK_SMALLEST, MARK_LARGEST, false);
    } else if (key === "mask") {
      if (item !== null && (typeof item !== "string" || !MASK_NAME.test(item))) throw new Error(INVALID);
      out[key] = item;
    } else {
      out[key] = integerIn(item, rangeOf(tool, key));
    }
  }
  return out;
}

/** `x, y, r` rounded half away from zero to 5 decimals, as the app stores circles. */
export function roundCircle(x: number, y: number, r: number): Circle {
  const round = (v: number) => Math.sign(v) * Math.round(Math.abs(v) * 1e5) / 1e5;
  return [round(x), round(y), round(r)];
}

/**
 * A full, normalised version 2 copy of the settings, as the engine's `check_settings` returns it. Version 1 is read
 * as version 2 with the new keys at their defaults (it has no `fabric`). Throws `Error` on anything it refuses.
 * Tools that are missing come from the defaults. The input is never changed.
 */
export function parseRetouch(value: unknown): RetouchSettings {
  if (!isObject(value) || (value.v !== 1 && value.v !== 2)) throw new Error(INVALID);
  const v1 = value.v === 1;
  const known = new Set<string>(["v", ...(v1 ? Object.keys(V1_KEYS) : TOOL_ORDER)]);
  if (Object.keys(value).some((key) => !known.has(key))) throw new Error(INVALID);
  const out: Record<string, unknown> = { v: 2 };
  for (const tool of TOOL_ORDER) {
    out[tool] = Object.hasOwn(value, tool)
      ? checkTool(tool, value[tool], v1 ? V1_KEYS[tool]! : Object.keys(DEFAULT_RETOUCH[tool]))
      : fresh(DEFAULT_RETOUCH[tool]);
  }
  return out as RetouchSettings;
}

/**
 * What a photo's stored settings mean, without ever throwing. `newer` is true when a newer app wrote them (`v` above
 * 2): the photo then opens with no tools. Missing or broken settings give the defaults.
 */
export function readRetouch(stored: unknown): { settings: RetouchSettings; newer: boolean } {
  if (isObject(stored) && typeof stored.v === "number" && stored.v > 2) {
    return { settings: parseRetouch({ v: 2 }), newer: true };
  }
  try {
    return { settings: parseRetouch(stored), newer: false };
  } catch {
    return { settings: parseRetouch({ v: 2 }), newer: false };
  }
}

/**
 * Tells `log`, once per photo, that its stored settings come from a newer version of the app (its tools are then off
 * here). Only the photo's id and the settings' version are told, never the settings.
 */
export function newerSettingsLog(log: (line: string) => void): (photoId: string, stored: unknown) => void {
  const told = new Set<string>();
  return (photoId, stored) => {
    if (told.has(photoId) || !readRetouch(stored).newer) return;
    told.add(photoId);
    const version = (stored as { v: number }).v;
    log(`Photo ${photoId}: its retouch settings come from a newer version of Ultimate Retoucher (settings version ${version}); its tools are off here.`);
  };
}

export function anyOn(s: RetouchSettings): boolean {
  return TOOL_ORDER.some((tool) => s[tool].on);
}

/** True when `after` turns on a tool that is off in `before`: the moment the licence is checked. */
export function turnsToolOn(before: RetouchSettings, after: RetouchSettings): boolean {
  return TOOL_ORDER.some((tool) => after[tool].on && !before[tool].on);
}

/**
 * `from`'s tools for another photo: its ticks and every slider value, with the hand spots, Fabric marks and painted
 * Volume mask of `onto` (they belong to that photo's picture).
 */
export function copyTools(from: RetouchSettings, onto: RetouchSettings): RetouchSettings {
  return fresh({
    ...from,
    heal: { ...from.heal, hand: onto.heal.hand },
    volume: { ...from.volume, mask: onto.volume.mask },
    fabric: { ...from.fabric, marks: onto.fabric.marks },
  });
}

export type Factors = {
  heal: number; healGate: number; even: number; skinTone: number; dodgeBurn: number; volume: number;
  fabricColour: number; fabricCrease: number; eyeVessels: number; eyeBrilliance: number;
};

/** The numbers the formula multiplies the changes by (spec §7). A tool that is off has the factor 0. */
export function factors(s: RetouchSettings): Factors {
  const amount = (tool: ToolId) => (s[tool].on ? s[tool].amount / 100 : 0);
  const heal = amount("heal");
  return {
    heal: Math.min(heal, 1),
    healGate: (100 - s.heal.sensitivity) / 100,
    even: (s.heal.evenTone * heal) / 50,
    skinTone: 0.4 * amount("skinTone"),
    dodgeBurn: 0.5 * amount("dodgeBurn"),
    volume: 0.5 * amount("volume"),
    fabricColour: (s.fabric.colour / 100) * amount("fabric"),
    fabricCrease: (s.fabric.creases / 100) * amount("fabric"),
    eyeVessels: amount("eyeVessels"),
    eyeBrilliance: amount("eyeBrilliance"),
  };
}

export type ChangeName =
  | "heal" | "healScore" | "even" | "skinTone" | "dodgeBurn" | "volume" | "hand" | "fabric"
  | "eyeVessels" | "eyeBrilliance" | "eyesBase" | "eyesEyeVessels" | "eyesEyeBrilliance";
/** How many channels each change picture has. */
export const CHANGE_CHANNELS: Record<ChangeName, 1 | 3 | 4> = {
  heal: 4,
  healScore: 1,
  even: 3,
  skinTone: 3,
  dodgeBurn: 1,
  volume: 1,
  hand: 4,
  fabric: 4,
  eyeVessels: 3,
  eyeBrilliance: 3,
  eyesBase: 3,
  eyesEyeVessels: 3,
  eyesEyeBrilliance: 3,
};
/** The eye atlases: the eye boxes at full resolution, at the atlas's own size (not the screen copy's). */
export const EYE_ATLASES = ["eyesBase", "eyesEyeVessels", "eyesEyeBrilliance"] as const;
export type EyeAtlasName = (typeof EYE_ATLASES)[number];
export const isEyeAtlas = (name: ChangeName): name is EyeAtlasName =>
  (EYE_ATLASES as readonly ChangeName[]).includes(name);
