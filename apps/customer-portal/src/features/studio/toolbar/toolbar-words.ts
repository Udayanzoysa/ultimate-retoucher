import { SECTION_WORDS } from "../camera-raw/recipe.ts";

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

/** Download shows the short word; the full name is what is said, and its tip. */
export const downloadWords = { text: "Download", name: "Download result" } as const;

/** Why Download cannot be used yet. An open tool is named only when closing it would leave a result to download. */
export function downloadBlocked(state: { hasResult: boolean; previewing: boolean; editing: boolean }): string {
  if (state.previewing) return "Apply adjustments before downloading";
  if (state.hasResult && state.editing) return "Apply or close the open tool before downloading";
  return "No result to download yet";
}
