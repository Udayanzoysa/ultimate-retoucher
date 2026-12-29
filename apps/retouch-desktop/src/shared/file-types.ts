/** Which files the app reads. Shared by the main process and the renderer: nothing here may import Node or Electron. */

/** The same list as the engine's (`files.py`). */
export const RAW_EXTENSIONS = [
  ".3fr", ".arw", ".cr2", ".cr3", ".crw", ".dcr", ".dng", ".erf", ".fff", ".iiq", ".kdc", ".mef", ".mos", ".mrw",
  ".nef", ".nrw", ".orf", ".pef", ".raf", ".raw", ".rw2", ".rwl", ".sr2", ".srf", ".srw", ".x3f",
];

/** The ordinary picture files. */
export const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".psd", ".urxm"];

/** Every file the app takes as a photo: the picture files and Camera RAW. */
export const PHOTO_EXTENSIONS = [...IMAGE_EXTENSIONS, ...RAW_EXTENSIONS];

/** Whether the path's extension is a Camera RAW type (case ignored). */
export function isRaw(path: string): boolean {
  const dot = path.lastIndexOf(".");
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return dot > slash && RAW_EXTENSIONS.includes(path.slice(dot).toLowerCase());
}

const TYPE_NAMES: Array<[name: string, extensions: string[]]> = [
  ["JPEG", [".jpg", ".jpeg"]],
  ["PNG", [".png"]],
  ["TIFF", [".tif", ".tiff"]],
  ["PSD", [".psd"]],
  ["URXM", [".urxm"]],
  ["WebP", [".webp"]],
  ["Camera RAW", RAW_EXTENSIONS],
];

/** The names of the file types the extensions stand for, once each, in a fixed order. */
export function fileTypeNames(extensions: readonly string[]): string[] {
  return TYPE_NAMES.filter(([, own]) => own.some((extension) => extensions.includes(extension))).map(([name]) => name);
}
