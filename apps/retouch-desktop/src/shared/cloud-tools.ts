/**
 * The settings only Retouch4me Cloud uses: the three tools our own engine does not have, Dodge & Burn's warmth, and
 * Eye Brilliance's amount, which goes further there.
 * They live under their own key `cloudTools` of a photo's settings, beside the versioned retouch settings, which the
 * engine checks and which stay as they are.
 */
import { toolEntry, type CatalogueToolId } from "./catalogue.ts";

export const CLOUD_TOOL_IDS = ["mattifier", "whiteTeeth", "cleanBackdrop"] as const;
export type CloudToolId = (typeof CLOUD_TOOL_IDS)[number];

export type CloudTools = {
  v: 1;
  mattifier: { on: boolean; amount: number };
  whiteTeeth: { on: boolean; amount: number };
  cleanBackdrop: { on: boolean; amount: number };
  dodgeBurnWarmth: number;
  /** Eye Brilliance's strength on the cloud, 0 to 200; null until one is set there: then the photo's own, 0 to 100, is used. */
  eyeBrillianceAmount: number | null;
};

/** The tools whose tick lives in `cloudTools`; every other tool of the catalogue lives in the retouch settings. */
export const isCloudTool = (id: CatalogueToolId): id is CloudToolId => (CLOUD_TOOL_IDS as readonly CatalogueToolId[]).includes(id);

const AMOUNT = (id: CloudToolId) => controlOf(id, "amount");
const WARMTH = controlOf("dodgeBurn", "warmth");
const BRILLIANCE = controlOf("eyeBrilliance", "amount");

function controlOf(id: CloudToolId | "dodgeBurn" | "eyeBrilliance", key: string) {
  return toolEntry(id).retouch4me.controls.find((control) => control.key === key)!;
}

export function defaultCloudTools(): CloudTools {
  const off = (id: CloudToolId) => ({ on: false, amount: AMOUNT(id).default });
  return {
    v: 1, mattifier: off("mattifier"), whiteTeeth: off("whiteTeeth"), cleanBackdrop: off("cleanBackdrop"),
    dodgeBurnWarmth: WARMTH.default, eyeBrillianceAmount: null,
  };
}

const INVALID = "The cloud tool settings aren’t valid.";

/** `value` as an object with exactly these keys. */
function exactly(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(INVALID);
  if (Object.keys(value).length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) throw new Error(INVALID);
  return value as Record<string, unknown>;
}

function wholeIn(value: unknown, { min, max }: { min: number; max: number }): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new Error(INVALID);
  return value;
}

/**
 * A copy of the settings. Throws `Error` on a wrong shape: a missing or unknown key, or a value outside its range.
 * `eyeBrillianceAmount` may be missing (it came later): it is null then.
 */
export function parseCloudTools(value: unknown): CloudTools {
  const later = typeof value === "object" && value !== null && Object.hasOwn(value, "eyeBrillianceAmount") ? ["eyeBrillianceAmount"] : [];
  const given = exactly(value, ["v", ...CLOUD_TOOL_IDS, "dodgeBurnWarmth", ...later]);
  const brilliance = given.eyeBrillianceAmount ?? null;
  if (given.v !== 1) throw new Error(INVALID);
  const tool = (id: CloudToolId) => {
    const { on, amount } = exactly(given[id], ["on", "amount"]);
    if (typeof on !== "boolean") throw new Error(INVALID);
    return { on, amount: wholeIn(amount, AMOUNT(id)) };
  };
  return {
    v: 1, mattifier: tool("mattifier"), whiteTeeth: tool("whiteTeeth"), cleanBackdrop: tool("cleanBackdrop"),
    dodgeBurnWarmth: wholeIn(given.dodgeBurnWarmth, WARMTH),
    eyeBrillianceAmount: brilliance === null ? null : wholeIn(brilliance, BRILLIANCE),
  };
}

/** What a photo's stored value means, without ever throwing: a missing or broken one gives the defaults. */
export function readCloudTools(value: unknown): CloudTools {
  try {
    return parseCloudTools(value);
  } catch {
    return defaultCloudTools();
  }
}

/** Whether a newer version of the app wrote the stored value: it reads as the defaults here, and must not be written over. */
export function cloudToolsNewer(value: unknown): boolean {
  return typeof value === "object" && value !== null && "v" in value && typeof value.v === "number" && value.v > 1;
}

/** True when `after` turns on a tool that is off in `before`: the moment the licence is checked. */
export function turnsCloudToolOn(before: CloudTools, after: CloudTools): boolean {
  return CLOUD_TOOL_IDS.some((id) => after[id].on && !before[id].on);
}
