import { SECTION_WORDS } from "../camera-raw/recipe.ts";
import type { CompareMode } from "../compare-canvas.tsx";

/** The toolbar’s view buttons: the three views, and the two layouts of Compare. */
export type ViewKey = "original" | "result" | "compare" | "slider" | "side";

/** For each button its short name, and the longer tip that says what it does. */
export type ViewWords = Record<ViewKey, { name: string; tip: string }>;

/** `cameraJpeg`: the photo is a RAW file, so its original is the camera’s own JPEG. */
export function viewWords(cameraJpeg: boolean): ViewWords {
  return {
    original: cameraJpeg ? { name: SECTION_WORDS.cameraJpeg, tip: "Show the camera JPEG" } : { name: "Original", tip: "Show the original photo" },
    result: { name: "Result", tip: "Show the result" },
    compare: { name: "Compare", tip: cameraJpeg ? "Compare the camera JPEG with the result" : "Compare the original with the result" },
    slider: { name: "Divider", tip: "Compare with a divider" },
    side: { name: "Side by side", tip: "Compare side by side" },
  };
}

/** The view button that is pressed for what the stage shows. */
export function pressedView(mode: CompareMode): "original" | "result" | "compare" {
  return mode === "slider" || mode === "side" ? "compare" : mode;
}

/** The buttons the arrow keys move through: the two layouts only while comparing, and none without a view to choose. */
export function toolbarKeys(mode: CompareMode | null): ViewKey[] {
  if (mode === null) return [];
  return ["original", "result", "compare", ...(pressedView(mode) === "compare" ? ["slider", "side"] as const : [])];
}

/** Download shows the short word; the full name is what is said, and its tip. */
export const downloadWords = { text: "Download", name: "Download result" } as const;

/**
 * The result’s link, or why Download cannot be used yet: it needs a result, and a version on screen, not a preview or an
 * open tool. An open tool is named only when closing it would leave a result to download.
 */
export function downloadLink({ href, previewing, editing }: { href?: string | null; previewing: boolean; editing: boolean }): { href: string } | { blocked: string } {
  if (previewing) return { blocked: "Apply adjustments before downloading" };
  if (!href) return { blocked: "No result to download yet" };
  return editing ? { blocked: "Apply or close the open tool before downloading" } : { href };
}
