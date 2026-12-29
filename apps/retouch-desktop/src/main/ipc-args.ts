import { CATALOGUE, type EngineId } from "../shared/catalogue.ts";
import { MOST_ITEMS, NO_SESSION_MENU, type MenuState, type ExportStatus, type TemplateBody } from "../shared/contract.ts";
import { parseCloudTools, type CloudTools } from "../shared/cloud-tools.ts";
import { CHANGE_CHANNELS, MASK_NAME, parseRetouch, TOOL_ORDER, type ChangeName, type RetouchSettings, type ToolId } from "../shared/retouch.ts";
import { parseRecipe, type RawRecipe } from "../shared/raw.ts";
import type { SkinMaskSettings } from "../shared/skin-mask.ts";
import { isAppearance, type Appearance } from "../shared/theme.ts";
import { MOST_WORKERS } from "./engine-pool.ts";
import { RetouchError } from "./errors.ts";
import { checkTemplate, isAbsoluteFolder, READY_MADE } from "./templates.ts";

/**
 * Checks for what the window sends to the main process. The window is sandboxed but not trusted: every handler
 * checks every argument here first. Each refusal is the same error, so it tells nothing about which rule failed; only
 * more photos than can be exported at once, which the customer can select, are named.
 */

export { MOST_ITEMS };
const TOO_MANY = `At most ${MOST_ITEMS.toLocaleString("en-US")} photos at a time. Select fewer photos.`;
const LONGEST_PATH = 4096;
const LONGEST_NAME = 60;
/** The form `randomUUID()` gives, which is how every id in the library is made. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const READY_MADE_IDS: ReadonlySet<string> = new Set(READY_MADE.map((template) => template.id));

/** The one refusal, also for a well-formed id that names nothing. */
export const invalidRequest = () => new RetouchError("invalid", "That request isn’t valid.");
const invalid = invalidRequest;

/** The items of a real list of 1 to 5,000 items. A hole counts as an undefined item. */
function list(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MOST_ITEMS) throw invalid();
  return Array.from(value);
}

/** One UUID. */
export function idArg(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) throw invalid();
  return value;
}

/** A Camera RAW recipe in its canonical form: anything `parseRecipe` does not accept is refused. */
export function rawRecipeArg(value: unknown): RawRecipe {
  const recipe = parseRecipe(value);
  if (!recipe) throw invalid();
  return recipe;
}

/** A photo and a point of its picture: 0..1 from the left and from the top edge. */
export function rawNeutralArgs(photoId: unknown, x: unknown, y: unknown): { photoId: string; x: number; y: number } {
  const part = (value: unknown): number => {
    if (typeof value !== "number" || !(value >= 0 && value <= 1)) throw invalid();
    return value;
  };
  return { photoId: idArg(photoId), x: part(x), y: part(y) };
}

/** 1 to 5,000 UUIDs, without duplicates, in the order given. */
export function idsArg(value: unknown): string[] {
  const ids = list(value).map(idArg);
  if (new Set(ids).size !== ids.length) throw invalid();
  return ids;
}

/** A UUID (the customer's own template) or a ready-made template's id. */
export function templateIdArg(value: unknown): string {
  if (typeof value === "string" && READY_MADE_IDS.has(value)) return value;
  return idArg(value);
}

/** 1 to 5,000 absolute paths, by the platform's own rule (the engine's), each at most 4,096 characters. */
export function pathsArg(value: unknown, platform: string = process.platform): string[] {
  return list(value).map((path) => {
    if (typeof path !== "string" || path.length > LONGEST_PATH || path.includes("\0")) throw invalid();
    if (!isAbsoluteFolder(path, platform)) throw invalid();
    return path;
  });
}

/** A session or template name: trimmed, then 1 to 60 characters (not UTF-16 units). */
export function nameArg(value: unknown): string {
  if (typeof value !== "string") throw invalid();
  const name = value.trim();
  const length = [...name].length;
  if (length < 1 || length > LONGEST_NAME) throw invalid();
  return name;
}

/**
 * The template to save: `id` null for a new one, else the UUID of the customer's own template (a ready-made one
 * cannot be saved). The body is checked by `checkTemplate`, whose messages the template editor shows; a chosen
 * folder's path is then checked like any path from the window.
 */
export function templateArg(value: unknown): { id: string | null; name: string; body: TemplateBody } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid();
  const fields = value as Record<string, unknown>;
  const id = fields.id === null ? null : idArg(fields.id);
  const name = nameArg(fields.name);
  const body = checkTemplate(fields.body);
  if (body.folder.mode === "chosen") pathsArg([body.folder.path]);
  return { id, name, body };
}

/** The retouch settings of a photo, checked by the same rules as the engine's. Missing tools get their defaults. */
export function retouchArg(value: unknown): RetouchSettings {
  try {
    return parseRetouch(value);
  } catch {
    throw invalid();
  }
}

/** The cloud tools of a photo, strictly: every key, each value in its range. */
export function cloudToolsArg(value: unknown): CloudTools {
  try {
    return parseCloudTools(value);
  } catch {
    throw invalid();
  }
}

/** The Skin Mask settings of a photo, strictly: a wrong field is refused, nothing falls back. */
export function skinMaskArg(value: unknown): SkinMaskSettings {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid();
  const v = value as Record<string, unknown>;
  if (v.coverage !== "face" && v.coverage !== "all") throw invalid();
  if (typeof v.sensitivity !== "number" || !Number.isInteger(v.sensitivity) || v.sensitivity < 0 || v.sensitivity > 100) throw invalid();
  if (typeof v.edgeRefine !== "boolean") throw invalid();
  return { coverage: v.coverage, sensitivity: v.sensitivity, edgeRefine: v.edgeRefine };
}

/** One of the five tools (Heal's Try again also covers its hand spots: there is no tool id for them). */
export function toolArg(value: unknown): ToolId {
  if (typeof value !== "string" || !(TOOL_ORDER as readonly string[]).includes(value)) throw invalid();
  return value as ToolId;
}

/** One of the change names: piece 1's six, `hand` and `fabric`. */
export function changeNameArg(value: unknown): ChangeName {
  if (typeof value !== "string" || !Object.hasOwn(CHANGE_CHANNELS, value)) throw invalid();
  return value as ChangeName;
}

/** How many photos are exported at once: 1 to 4. */
export function workersArg(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MOST_WORKERS) throw invalid();
  return value;
}

/** Where a page of rows begins: a whole number from 0. */
export function offsetArg(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
}

const EXPORT_STATUSES: readonly unknown[] = ["waiting", "working", "done", "failed", "stopped"] satisfies ExportStatus[];

/** One export state, or undefined for all. */
export function exportStatusArg(value: unknown): ExportStatus | undefined {
  if (value !== undefined && !EXPORT_STATUSES.includes(value)) throw invalid();
  return value as ExportStatus | undefined;
}

/** One of the two engines' ids. */
export function engineArg(value: unknown): EngineId {
  const engine = CATALOGUE.engines.find(({ id }) => id === value);
  if (!engine) throw invalid();
  return engine.id;
}

/** The photos of an export or a Save back: as `idsArg`, but too many are refused with the limit. */
function photosArg(value: unknown): string[] {
  if (Array.isArray(value) && value.length > MOST_ITEMS) throw new RetouchError("too_many", TOO_MANY);
  return idsArg(value);
}

/** The photos to save back. */
export const saveBackArg = photosArg;

/** What an export is started with, as the Export box showed it. */
export type ExportArgs = {
  photoIds: string[]; templateId: string; expectedEngine: EngineId;
  /** The credits for one photo in the cloud; null when the box showed no price, and always for our own engine. */
  unitCredits: number | null;
};

export function exportArgs(photoIds: unknown, templateId: unknown, expectedEngine: unknown, expectedUnitCredits: unknown): ExportArgs {
  const args = { photoIds: photosArg(photoIds), templateId: templateIdArg(templateId), expectedEngine: engineArg(expectedEngine) };
  if (args.expectedEngine === "local" || expectedUnitCredits === null) return { ...args, unitCredits: null };
  if (typeof expectedUnitCredits !== "number" || !Number.isFinite(expectedUnitCredits) || expectedUnitCredits < 0) throw invalid();
  return { ...args, unitCredits: expectedUnitCredits };
}

/** One of the Appearance choices: "system", "light" or "dark". */
export function appearanceArg(value: unknown): Appearance {
  if (!isAppearance(value)) throw invalid();
  return value;
}

const LONGEST_SIDE = 65535;

/** A Portrait Volume mask from the window: `{ width, height, data }` with one byte in `data` for each pixel. */
export function maskArg(value: unknown): { width: number; height: number; data: ArrayBuffer } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid();
  const { width, height, data } = value as Record<string, unknown>;
  const side = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= LONGEST_SIDE;
  if (!side(width) || !side(height) || !(data instanceof ArrayBuffer) || data.byteLength !== width * height) throw invalid();
  return { width, height, data };
}

/** The name of a mask file: 16 lowercase hex digits. */
export function maskNameArg(value: unknown): string {
  if (typeof value !== "string" || !MASK_NAME.test(value)) throw invalid();
  return value;
}

const MENU_FIELDS = Object.keys(NO_SESSION_MENU) as (keyof MenuState)[];

/** Validate the renderer menu state before it reaches the native menu. */
export function menuStateArg(value: unknown): MenuState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid();
  const fields = value as Record<string, unknown>;
  if (Object.keys(fields).length !== MENU_FIELDS.length) throw invalid();
  if (!MENU_FIELDS.every((name) => Object.hasOwn(fields, name) && typeof fields[name] === "boolean")) throw invalid();
  const { session, lightroom, canAddPhotos, canExport, canSaveBack } = fields as unknown as MenuState;
  return { session, lightroom, canAddPhotos, canExport, canSaveBack };
}
