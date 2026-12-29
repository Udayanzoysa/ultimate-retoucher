/**
 * The tool catalogue shared with the server and the website: the app's pinned copy, so it works offline. It must stay
 * equal to the contract file (`test/fixtures/catalogue-v1.json`; `test/catalogue.test.ts` compares them): never change a
 * value here alone. Nothing here may import Electron.
 */

export const CATALOGUE_VERSION = 1;
/** The version of a selection: the ticked tools of one photo on one engine. */
export const SELECTION_VERSION = 1;
/** The version of the table that turns a selection into Retouch4me Cloud's tasks. */
export const MAPPING_VERSION = 1;
export const CLOUD_RECIPE = 2;

/** Where a photo is processed: the stored and sent ids. People see `ENGINE_NAMES`. */
export type EngineId = "local" | "retouch4me";
export type CatalogueToolId =
  | "heal" | "mattifier" | "dodgeBurn" | "volume" | "skinTone"
  | "eyeVessels" | "eyeBrilliance" | "whiteTeeth" | "fabric" | "cleanBackdrop";
export type ReasonCode =
  | "not_on_engine" | "needs_marks" | "no_marks" | "amount_zero" | "pro_required" | "cloud_off" | "vendor_unconfigured";

export type CatalogueControl = { key: string; label: string; min: number; max: number; default: number };
/** One tool on one engine. `reason` says why it is not available there. */
export type ToolOnEngine = { available: boolean; needsMarks: boolean; reason: ReasonCode | null; controls: readonly CatalogueControl[] };
/** `standardPercent` is the vendor's strength, in hundredths, that Amount 100 stands for. */
export type ToolOnCloud = ToolOnEngine & { plugin: string; standardPercent: number };
export type CatalogueTool = { id: CatalogueToolId; name: string; local: ToolOnEngine; retouch4me: ToolOnCloud };
export type Catalogue = {
  catalogueVersion: number;
  selectionVersion: number;
  mappingVersion: number;
  cloudRecipe: number;
  engines: readonly { id: EngineId; name: string }[];
  reasons: Record<ReasonCode, string>;
  /** The vendor's documented order of the tasks in one request. */
  cloudOrder: readonly CatalogueToolId[];
  marks: { most: number; smallest: number; largest: number };
  /** In the order the tools are shown. */
  tools: readonly CatalogueTool[];
};

export const CATALOGUE: Catalogue = {
  catalogueVersion: 1,
  selectionVersion: 1,
  mappingVersion: 1,
  cloudRecipe: 2,
  engines: [
    { id: "local", name: "Ultimate Retoucher" },
    { id: "retouch4me", name: "Retouch4me Cloud" },
  ],
  reasons: {
    not_on_engine: "Not available with Ultimate Retoucher processing yet.",
    needs_marks: "Mark the clothes on this photo first.",
    no_marks: "No clothes are marked on this photo, so Fabric is skipped.",
    amount_zero: "This tool is set to 0, so it is not applied.",
    pro_required: "Retouch4me Cloud is part of Pro.",
    cloud_off: "Retouch4me Cloud is not open yet.",
    vendor_unconfigured: "Retouch4me Cloud is not set up on this server.",
  },
  cloudOrder: [
    "cleanBackdrop", "heal", "fabric", "eyeVessels", "eyeBrilliance",
    "whiteTeeth", "mattifier", "dodgeBurn", "skinTone", "volume",
  ],
  marks: { most: 64, smallest: 0.002, largest: 0.05 },
  tools: [
    {
      id: "heal", name: "Heal",
      local: {
        available: true, needsMarks: false, reason: null,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 200, default: 100 },
          { key: "sensitivity", label: "Sensitivity", min: 0, max: 100, default: 50 },
          { key: "evenTone", label: "Even tone", min: 0, max: 100, default: 0 },
        ],
      },
      retouch4me: {
        available: true, needsMarks: false, reason: null, plugin: "Heal", standardPercent: 100,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 100, default: 100 },
        ],
      },
    },
    {
      id: "mattifier", name: "Mattifier",
      local: {
        available: false, needsMarks: false, reason: "not_on_engine",
        controls: [],
      },
      retouch4me: {
        available: true, needsMarks: false, reason: null, plugin: "Mattifier", standardPercent: 45,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 200, default: 100 },
        ],
      },
    },
    {
      id: "dodgeBurn", name: "Dodge & Burn",
      local: {
        available: true, needsMarks: false, reason: null,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 200, default: 100 },
        ],
      },
      retouch4me: {
        available: true, needsMarks: false, reason: null, plugin: "Dodge Burn", standardPercent: 100,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 200, default: 100 },
          { key: "warmth", label: "Warmth", min: 0, max: 100, default: 20 },
        ],
      },
    },
    {
      id: "volume", name: "Portrait Volume",
      local: {
        available: true, needsMarks: false, reason: null,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 200, default: 100 },
        ],
      },
      retouch4me: {
        available: true, needsMarks: false, reason: null, plugin: "Portrait Volumes", standardPercent: 100,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 200, default: 100 },
        ],
      },
    },
    {
      id: "skinTone", name: "Skin Tone",
      local: {
        available: true, needsMarks: false, reason: null,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 200, default: 100 },
        ],
      },
      retouch4me: {
        available: true, needsMarks: false, reason: null, plugin: "Skin Tone", standardPercent: 75,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 200, default: 100 },
        ],
      },
    },
    {
      id: "eyeVessels", name: "Eye Vessels",
      local: {
        available: true, needsMarks: false, reason: null,
        controls: [
          { key: "amount", label: "Strength", min: 0, max: 100, default: 100 },
        ],
      },
      retouch4me: {
        available: true, needsMarks: false, reason: null, plugin: "Eye Vessels", standardPercent: 100,
        controls: [
          { key: "amount", label: "Strength", min: 0, max: 100, default: 100 },
        ],
      },
    },
    {
      id: "eyeBrilliance", name: "Eye Brilliance",
      local: {
        available: true, needsMarks: false, reason: null,
        controls: [
          { key: "amount", label: "Strength", min: 0, max: 100, default: 100 },
        ],
      },
      retouch4me: {
        available: true, needsMarks: false, reason: null, plugin: "Eye Brilliance", standardPercent: 100,
        controls: [
          { key: "amount", label: "Strength", min: 0, max: 200, default: 100 },
        ],
      },
    },
    {
      id: "whiteTeeth", name: "White Teeth",
      local: {
        available: false, needsMarks: false, reason: "not_on_engine",
        controls: [],
      },
      retouch4me: {
        available: true, needsMarks: false, reason: null, plugin: "White Teeth", standardPercent: 100,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 100, default: 100 },
        ],
      },
    },
    {
      id: "fabric", name: "Fabric",
      local: {
        available: true, needsMarks: true, reason: null,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 200, default: 100 },
          { key: "creases", label: "Creases", min: 0, max: 100, default: 60 },
          { key: "colour", label: "Colour evenness", min: 0, max: 100, default: 30 },
        ],
      },
      retouch4me: {
        available: true, needsMarks: false, reason: null, plugin: "Fabric", standardPercent: 39,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 200, default: 100 },
        ],
      },
    },
    {
      id: "cleanBackdrop", name: "Clean Backdrop",
      local: {
        available: false, needsMarks: false, reason: "not_on_engine",
        controls: [],
      },
      retouch4me: {
        available: true, needsMarks: false, reason: null, plugin: "Clean Backdrop", standardPercent: 100,
        controls: [
          { key: "amount", label: "Amount", min: 0, max: 100, default: 100 },
        ],
      },
    },
  ],
};

export const ENGINE_NAMES = Object.fromEntries(CATALOGUE.engines.map(({ id, name }) => [id, name])) as Record<EngineId, string>;

const BY_ID = new Map(CATALOGUE.tools.map((tool) => [tool.id, tool]));

export function toolEntry(id: CatalogueToolId): CatalogueTool {
  return BY_ID.get(id)!;
}

/** What people read for a reason code. */
export function reasonText(code: ReasonCode): string {
  return CATALOGUE.reasons[code];
}
