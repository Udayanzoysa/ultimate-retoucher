/**
 * What the Skin Mask section knows about the open photo: where finding its skin stands, what the photo then shows, and
 * the words for it. Pure, free of React and of the bridge; `skin-mask-panel.tsx` and `photo-view.tsx` use it.
 */
import type { ChangeData, PhotoView, Result, SkinMaskStatus } from "../shared/contract.ts";
import { SKIN_WORDS, skinChannel, type SkinLook, type SkinMaskSettings } from "../shared/skin-mask.ts";
import type { SkinView } from "./retouch-canvas.ts";

/** The tools' words for a photo they could not be prepared for: here, a skin map that could not be read. */
const COULDNT = "Couldn’t prepare this tool.";

export type SkinMaps = { score: ChangeData; cut: ChangeData };
export type SkinFound =
  | { state: "finding" } | { state: "ready"; maps: SkinMaps }
  | { state: "none"; message: string } | { state: "failed"; message: string };
/** The photo and the screen copy of it that the skin was asked for: its maps fit no other picture. */
export type SkinAsked = { photoId: string; screenUrl: string | null };
export type SkinAnswer = SkinAsked & { found: SkinFound };
/** A line of the section, and whether it tells of a problem. */
export type SkinLine = { text: string; problem: boolean };
/** Where the last save of a photo's mask stands: still running, or what it said. */
export type SkinSave = "saving" | SkinLine;
/** The last save of each photo, by photo id: one photo's save is never another's. */
export type SkinSaves = ReadonlyMap<string, SkinSave>;
/** Settings moved on screen, which may not be saved with their photo yet. */
export type SkinEdit = { photoId: string; settings: SkinMaskSettings };

type Photo = Pick<PhotoView, "id" | "screenUrl">;
const FINDING: SkinFound = { state: "finding" };

/**
 * The answer to what was `asked`, taken into the state. `maps` are the two maps of a `ready` skin (null: one could not
 * be read). Unchanged when the section has closed or asks for something else by now, when the answer is about another
 * photo or `stale`, and while the photo is still being read (`working`: it is asked again once its screen copy comes).
 */
export function heard(now: SkinAnswer | null, asked: SkinAsked, status: SkinMaskStatus, maps: SkinMaps | null): SkinAnswer | null {
  if (!now || now.photoId !== asked.photoId || now.screenUrl !== asked.screenUrl || status.photoId !== asked.photoId) return now;
  switch (status.state) {
    case "stale": case "working": return now;
    case "ready": return { ...asked, found: maps ? { state: "ready", maps } : { state: "failed", message: COULDNT } };
    default: return { ...asked, found: { state: status.state, message: status.message } };
  }
}

/** Where the skin of `photo`, as it is now, stands: still being found when the answer is for another photo or screen copy. */
export function answerFor(answer: SkinAnswer | null, photo: Photo): SkinFound {
  return answer && answer.photoId === photo.id && answer.screenUrl === photo.screenUrl ? answer.found : FINDING;
}

/** The section's line: where the skin stands (`found`; null: the section is closed), else where the photo's last save stands. */
export function skinLine(found: SkinFound | null, save: SkinSave | null): SkinLine | null {
  if (!found || found.state === "ready") return save === "saving" ? { text: SKIN_WORDS.saving, problem: false } : save;
  if (found.state === "finding") return { text: SKIN_WORDS.finding, problem: false };
  return { text: found.message, problem: found.state === "failed" };
}

export const canSave = (found: SkinFound, save: SkinSave | null): boolean => found.state === "ready" && save !== "saving";

export const NO_SAVES: SkinSaves = new Map();

/**
 * Whether Save takes the keyboard focus back: its save is over, the photo shown is the one whose Save had the focus
 * (`had`), and the focus went nowhere else.
 */
export function focusBack(had: string | null, photoId: string | null, saving: boolean, nothingFocused: boolean): boolean {
  return had !== null && had === photoId && !saving && nothingFocused;
}

/** The saves with this photo's put in place (null: it has none). */
export function withSave(saves: SkinSaves, photoId: string, save: SkinSave | null): SkinSaves {
  const next = new Map(saves);
  if (save) next.set(photoId, save);
  else next.delete(photoId);
  return next;
}

/** The saves without what this photo's last one said; one that still runs stays. Unchanged when there is nothing to take away. */
export function withoutLine(saves: SkinSaves, photoId: string): SkinSaves {
  const save = saves.get(photoId);
  return save === undefined || save === "saving" ? saves : withSave(saves, photoId, null);
}

/** What a finished save says; nothing when the dialog was cancelled. */
export function savedLine(result: Result<{ saved: string } | { cancelled: true } | { error: string }>): SkinLine | null {
  if (!result.ok) return { text: SKIN_WORDS.failed(result.message), problem: true };
  if ("cancelled" in result.value) return null;
  if ("error" in result.value) return { text: SKIN_WORDS.failed(result.value.error), problem: true };
  return { text: SKIN_WORDS.saved, problem: false };
}

/** The settings on screen: the newest move of this photo's controls, else what is saved with it. */
export function settingsShown(edit: SkinEdit | null, photo: Pick<PhotoView, "id" | "skinMask">): SkinMaskSettings {
  return edit?.photoId === photo.id ? edit.settings : photo.skinMask;
}

export const viewOf = (settings: SkinMaskSettings, look: SkinLook): SkinView =>
  ({ look, channel: skinChannel(settings), sensitivity: settings.sensitivity });

/**
 * What the canvas draws for the open section (`skin`; null: it is closed) over its base, the screen copy at `url`: the
 * view with the photo's maps, or without maps when no face was found (nothing is skin). Null, the photo itself, until
 * the skin is found, when it could not be, and while the base is not this photo's current screen copy.
 */
export function skinDrawing(
  skin: { answer: SkinAnswer | null; view: SkinView } | null, photo: Photo, base: { url: string; ok: boolean } | null,
): { maps: SkinMaps | null; view: SkinView } | null {
  if (!skin || !base?.ok || !photo.screenUrl || base.url !== photo.screenUrl) return null;
  const found = answerFor(skin.answer, photo);
  if (found.state === "ready") return { maps: found.maps, view: skin.view };
  return found.state === "none" ? { maps: null, view: skin.view } : null;
}
