import type { Template, TemplateBody } from "../shared/contract.ts";
import { COMPRESSION_NAMES, SPACE_NAMES } from "../shared/template-words.ts";
import { RetouchError } from "./errors.ts";
import { URXM_EXTENSION } from "./urxm.ts";

export const EXTENSION = { jpeg: ".jpg", tiff: ".tif", psd: ".psd", urxm: URXM_EXTENSION } as const;

const body = (values: Partial<TemplateBody> & Pick<TemplateBody, "fileType" | "bits" | "colourSpace" | "suffix">): TemplateBody => ({
  v: 1, quality: 90, compression: "zip", layers: "flat", size: { mode: "full" }, ppi: 300, sharpen: "none",
  metadata: "all", removeLocation: false, addNumber: false, folder: { mode: "beside" }, after: "nothing", ...values,
});

export const READY_MADE: readonly Template[] = [
  {
    id: "ready-web-srgb-2048", name: "Web sRGB 2048 px", readyMade: true, version: 1,
    body: body({
      fileType: "jpeg", quality: 85, bits: 8, colourSpace: "srgb", size: { mode: "long-edge", pixels: 2048 }, ppi: 72,
      sharpen: "screen", metadata: "copyright-contact", removeLocation: true, suffix: "_Web",
    }),
  },
  {
    id: "ready-client-jpeg", name: "Client JPEG full size", readyMade: true, version: 1,
    body: body({ fileType: "jpeg", quality: 95, bits: 8, colourSpace: "srgb", suffix: "_Final" }),
  },
  {
    id: "ready-print-tiff", name: "Print Adobe RGB 16-bit TIFF", readyMade: true, version: 1,
    body: body({ fileType: "tiff", bits: 16, compression: "zip", colourSpace: "adobe-rgb", sharpen: "print", suffix: "_Print" }),
  },
  {
    id: "ready-photoshop-layered", name: "Photoshop layered PSD", readyMade: true, version: 1,
    body: body({ fileType: "psd", bits: 16, layers: "layered", colourSpace: "source", suffix: "_Layered", after: "photoshop" }),
  },
];

// ---------------------------------------------------------------- checks
// The engine (backend/desktop/ur_engine/export.py, check_template) applies the same rules in the same order.
// It never sees "urxm": the exporter asks it for a TIFF and encrypts that.

const NEWER = "This template was made by a newer version of Ultimate Retoucher.";
const UNKNOWN = "This template has a setting this version of Ultimate Retoucher doesn’t know.";
const QUALITY = "Quality must be a whole number from 0 to 100.";
const LONG_EDGE = "The long edge must be from 16 to 30,000 pixels.";
const MEGAPIXELS = "Megapixels must be from 0.1 to 102.";
const PPI = "Resolution must be from 1 to 1,200 ppi.";
const SUFFIX = "The name ending can use letters, numbers, spaces, - and _ only, up to 40.";
const FOLDER = "Choose a folder for this template.";

/** Every field, in the order the engine checks them. */
const FIELDS = ["v", "fileType", "bits", "layers", "quality", "compression", "colourSpace", "size", "ppi", "sharpen",
  "metadata", "removeLocation", "suffix", "addNumber", "folder", "after"] as const;
const SIZE_FIELDS: Record<string, readonly string[]> = {
  "full": ["mode"], "long-edge": ["mode", "pixels"], "megapixels": ["mode", "megapixels"],
};
const FOLDER_FIELDS: Record<string, readonly string[]> = { beside: ["mode"], chosen: ["mode", "path"] };
const BITS: Record<string, { allowed: readonly number[]; message: string }> = {
  jpeg: { allowed: [8], message: "JPEG files are 8-bit." },
  tiff: { allowed: [8, 16], message: "TIFF files are 8 or 16-bit." },
  psd: { allowed: [16], message: "PSD files are written in 16-bit." },
  urxm: { allowed: [8, 16], message: "URXM files are 8 or 16-bit." },
};
const ONLY_PSD_LAYERS = "Only PSD files can have layers.";
const NO_URXM_IN_PHOTOSHOP = "Photoshop can’t open .urxm files.";
const CHOICES = {
  fileType: ["jpeg", "tiff", "psd", "urxm"],
  layers: ["flat", "layered"],
  compression: ["none", "lzw", "zip"],
  colourSpace: ["srgb", "adobe-rgb", "display-p3", "prophoto", "source"],
  sharpen: ["none", "screen", "print"],
  metadata: ["all", "copyright-contact", "none"],
  after: ["nothing", "photoshop", "folder"],
} as const;
const SUFFIX_PATTERN = /^[\p{L}\p{N} _-]{0,40}$/u;

const invalid = (message: string) => new RetouchError("invalid", message);
type Fields = Record<string, unknown>;

/** The value when it is a whole number (a boolean or a string is not), else null. */
const whole = (value: unknown): number | null => (Number.isInteger(value) ? (value as number) : null);
const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

function choice<K extends keyof typeof CHOICES>(fields: Fields, field: K): (typeof CHOICES)[K][number] {
  const value = fields[field];
  if (typeof value !== "string" || !(CHOICES[field] as readonly string[]).includes(value)) {
    throw invalid(`The template has no valid ${field}.`);
  }
  return value as (typeof CHOICES)[K][number];
}

function flag(fields: Fields, field: string): boolean {
  const value = fields[field];
  if (typeof value !== "boolean") throw invalid(`The template has no valid ${field}.`);
  return value;
}

const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

function noUnknown(fields: Fields, known: readonly string[]): void {
  if (!Object.keys(fields).every((key) => known.includes(key))) throw invalid(UNKNOWN);
}

function checkSize(size: unknown): TemplateBody["size"] {
  const mode = isObject(size) ? size.mode : undefined;
  if (isObject(size) && typeof mode === "string" && Object.hasOwn(SIZE_FIELDS, mode)) noUnknown(size, SIZE_FIELDS[mode]!);
  if (isObject(size) && mode === "full") return { mode: "full" };
  if (isObject(size) && mode === "long-edge") {
    const pixels = whole(size.pixels);
    if (pixels === null || pixels < 16 || pixels > 30_000) throw invalid(LONG_EDGE);
    return { mode: "long-edge", pixels };
  }
  if (isObject(size) && mode === "megapixels") {
    const megapixels = finite(size.megapixels);
    if (megapixels === null || megapixels < 0.1 || megapixels > 102) throw invalid(MEGAPIXELS);
    return { mode: "megapixels", megapixels };
  }
  throw invalid("The template has no valid size.");
}

/**
 * Whether a chosen folder's path is absolute by the platform's own rule, as the engine applies it
 * (Python 3.13+ rule; the frozen engine is 3.14). Windows: a drive letter plus a separator, or a UNC
 * prefix; a path starting with one "/" or "\\" is not absolute, nor is "C:out". Mac: a leading "/".
 */
export function isAbsoluteFolder(path: string, platform: string): boolean {
  if (platform === "win32") return /^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(path);
  return path.startsWith("/");
}

function checkFolder(folder: unknown): TemplateBody["folder"] {
  const mode = isObject(folder) ? folder.mode : undefined;
  if (isObject(folder) && typeof mode === "string" && Object.hasOwn(FOLDER_FIELDS, mode)) noUnknown(folder, FOLDER_FIELDS[mode]!);
  if (isObject(folder) && mode === "beside") return { mode: "beside" };
  if (isObject(folder) && mode === "chosen") {
    const path = folder.path;
    if (typeof path !== "string" || !isAbsoluteFolder(path, process.platform)) throw invalid(FOLDER);
    return { mode: "chosen", path };
  }
  throw invalid("The template has no valid folder.");
}

/** A clean copy of a template body (only the known fields), or a RetouchError with the message the plan pins. */
export function checkTemplate(input: unknown): TemplateBody {
  if (!isObject(input)) throw invalid("The template must be an object.");
  if (whole(input.v) !== 1) throw new RetouchError("newer", NEWER);
  noUnknown(input, FIELDS);
  const missing = FIELDS.find((field) => !Object.hasOwn(input, field));
  if (missing) throw invalid(`The template has no ${missing} setting.`);

  const fileType = choice(input, "fileType");
  const { allowed, message } = BITS[fileType]!;
  const bits = whole(input.bits);
  if (bits === null || !allowed.includes(bits)) throw invalid(message);
  const layers = choice(input, "layers");
  if (layers === "layered" && fileType !== "psd") throw invalid(ONLY_PSD_LAYERS);
  const quality = whole(input.quality);
  if (quality === null || quality < 0 || quality > 100) throw invalid(QUALITY);
  const compression = choice(input, "compression");
  const colourSpace = choice(input, "colourSpace");
  const size = checkSize(input.size);
  const ppi = whole(input.ppi);
  if (ppi === null || ppi < 1 || ppi > 1200) throw invalid(PPI);
  const sharpen = choice(input, "sharpen");
  const metadata = choice(input, "metadata");
  const removeLocation = flag(input, "removeLocation");
  const suffix = input.suffix;
  if (typeof suffix !== "string" || !SUFFIX_PATTERN.test(suffix)) throw invalid(SUFFIX);
  const addNumber = flag(input, "addNumber");
  const folder = checkFolder(input.folder);
  const after = choice(input, "after");
  if (after === "photoshop" && fileType === "urxm") throw invalid(NO_URXM_IN_PHOTOSHOP);
  return {
    v: 1, fileType, quality, bits: bits as 8 | 16, compression, layers, colourSpace, size, ppi, sharpen,
    metadata, removeLocation, suffix, addNumber, folder, after,
  };
}

// ---------------------------------------------------------------- size, names, words

/** The export's size: never enlarged, each side rounded (halves up) and at least 1. Same rules as the engine's output_size. */
export function outputSize(width: number, height: number, template: Pick<TemplateBody, "size">): { width: number; height: number } {
  const { size } = template;
  let scale = 1;
  if (size.mode === "long-edge") scale = Math.min(1, size.pixels / Math.max(width, height));
  else if (size.mode === "megapixels") scale = Math.min(1, Math.sqrt((size.megapixels * 1e6) / (width * height)));
  if (scale >= 1) return { width, height };
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** `<stem><suffix>[_NNN]<ext>`: the source's last extension is replaced; NNN is `index` padded to 3 digits. */
export function outputName(sourceName: string, template: TemplateBody, index: number): string {
  const dot = sourceName.lastIndexOf(".");
  const stem = dot > 0 ? sourceName.slice(0, dot) : sourceName;
  const number = template.addNumber ? `_${String(index).padStart(3, "0")}` : "";
  return `${stem}${template.suffix}${number}${EXTENSION[template.fileType]}`;
}

/** One line for the template picker, e.g. "JPEG 8-bit · sRGB · 2048 px long edge · beside the original". */
export function describeTemplate(template: TemplateBody): string {
  const type = template.fileType.toUpperCase();
  const file = template.fileType === "tiff" || template.fileType === "urxm"
    ? `${type} ${template.bits}-bit ${COMPRESSION_NAMES[template.compression]}`
    : template.layers === "layered" ? `${type} ${template.bits}-bit layered` : `${type} ${template.bits}-bit`;
  const { size, folder } = template;
  const sizeText = size.mode === "full" ? "full size"
    : size.mode === "long-edge" ? `${size.pixels} px long edge` : `${size.megapixels} megapixels`;
  const place = folder.mode === "beside" ? "beside the original" : `in ${folder.path}`;
  return [file, SPACE_NAMES[template.colourSpace], sizeText, place].join(" · ");
}

/**
 * A rough size of the exported file: the pixels at 3 channels, 10% extra, and 64 KiB for the profile and metadata.
 * A layered file holds the Photo layer, one layer per tool that is on (`toolsOn`) and the merged picture: 2 + toolsOn pictures.
 */
export function estimateBytes(
  width: number, height: number, template: Pick<TemplateBody, "size" | "bits" | "layers">, toolsOn = 0,
): number {
  const out = outputSize(width, height, template);
  const pictures = template.layers === "layered" ? 2 + toolsOn : 1;
  // width × height × 3 × (bits / 8) × 1.1 per picture, worked in whole numbers so 1.1 adds no rounding error.
  return Math.ceil((out.width * out.height * 3 * template.bits * 11 * pictures) / 80) + 65_536;
}
