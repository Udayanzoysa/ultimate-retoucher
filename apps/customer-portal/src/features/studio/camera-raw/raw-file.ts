/** Camera RAW files in the Studio's file list: which names count, how big they may be, and the words around them. */

export const RAW_EXTENSIONS = [".cr3", ".cr2", ".nef", ".arw", ".raf", ".dng"] as const;

const RAW_MIME_TYPES = [
  "image/x-canon-cr3",
  "image/x-canon-cr2",
  "image/x-nikon-nef",
  "image/x-sony-arw",
  "image/x-fujifilm-raf",
  "image/x-adobe-dng",
];

const IMAGE_ACCEPT = ["image/jpeg", "image/png", "image/webp", ".jpeg", ".jpg", ".png", ".webp"];

/** Whether a file name ends in a Camera RAW extension, whatever its case. */
export function isRawName(name: string): boolean {
  const lower = name.toLowerCase();
  return RAW_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** The file picker's `accept` list: the image types the Studio always took, plus the RAW extensions and their MIME types. */
export function acceptList(): string {
  return [...IMAGE_ACCEPT, ...RAW_EXTENSIONS, ...RAW_MIME_TYPES].join(",");
}

export const MAX_RAW_BYTES = 512 * 1024 * 1024;

export const RAW_WORDS = {
  dropHint: "JPEG, PNG, WebP or Camera RAW (CR3, CR2, NEF, ARW, RAF, DNG) · Up to 64 MB, Camera RAW up to 512 MB",
  chooseError: "Choose a JPEG, PNG, WebP or Camera RAW photo.",
  sizeError: "Choose a non-empty Camera RAW file up to 512 MB.",
} as const;
