/**
 * Which picture the open photo shows, Result or Original, pure: the choice held for one photo, and the words of the one
 * button that switches it. Free of React and of the bridge.
 */

/** The choice made for one photo (null: no photo is open). */
export type OriginalView = { photoId: string | null; original: boolean };
export const RESULT_VIEW: OriginalView = { photoId: null, original: false };

/** The choice for the photo open now: the same object for the photo it was made for, Result for any other. */
export function viewFor(view: OriginalView, photoId: string | null): OriginalView {
  return view.photoId === photoId ? view : { photoId, original: false };
}

/** The button's words: `text` names the picture chosen now, `action` (its aria-label) what a press does. */
export function viewWords(original: boolean): { text: string; action: string } {
  return original ? { text: "Original", action: "Show result" } : { text: "Result", action: "Show original" };
}
