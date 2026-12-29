/**
 * Compare's state, pure: the pan held for one photo (shared by the Before and After panes), the Zoom to eyes viewport
 * and the photo window each pane shows. Free of React and of the bridge.
 */
import type { OpenTools } from "../shared/contract.ts";
import { boxPixels, EYE_WORDS, eyesOfFace, firstFace, type EyeFact } from "../shared/eyes.ts";
import type { Window } from "../shared/retouch-formula.ts";
import type { Factors, ToolId } from "../shared/retouch.ts";
import { panAfterZoom } from "./zoom.ts";

export type Pan = { x: number; y: number };
export const NO_PAN: Pan = { x: 0, y: 0 };
/** The pan held for one photo (the photo centre's offset from the pane centre, CSS px) and the scale it was held at. */
export type Held = Pan & { id: string; scale: number };

/** The held pan for this photo at this scale: centred for another photo, scaled with the zoom for the same one. */
export function settled(held: Held, id: string, scale: number): Pan {
  return held.id === id ? panAfterZoom(held, held.scale, scale) : NO_PAN;
}

export type Compare = { on: boolean };
/** The most Compare magnifies: 1 device pixel per photo pixel (100 %), where the atlases are 1:1. The ordinary view keeps largestScale. */
export const COMPARE_LARGEST = 1;

/** The eye tools, in tool order. */
const EYE_TOOLS: readonly ToolId[] = ["eyeVessels", "eyeBrilliance"];
/** The margin Zoom to eyes leaves round the eyes, a share of their union's longer side, on every side. */
const EYES_MARGIN = 0.08;

/** The first ready eye tool's facts.eyes, null when no ready eye tool has them. */
function readyEyes(tools: OpenTools | null): EyeFact[] | null {
  if (tools === null) return null;
  for (const id of EYE_TOOLS) {
    const status = tools.tools[id];
    if (status && status.state === "ready" && status.facts.eyes !== undefined) return status.facts.eyes;
  }
  return null;
}

/** The eyes the open photo's tools know: the first ready eye tool's facts.eyes, else []. */
export function eyesOf(tools: OpenTools | null): EyeFact[] {
  return readyEyes(tools) ?? [];
}

/**
 * The factors Compare's window draws with: an eye tool's factor is kept only while that tool is ready (its change has
 * arrived and it has not failed), else 0, so the eye atlases add no term for it inside the eye boxes. The input is
 * not changed.
 */
export function compareFactors(f: Factors, tools: OpenTools | null): Factors {
  const out = { ...f };
  for (const id of ["eyeVessels", "eyeBrilliance"] as const) if (tools?.tools[id]?.state !== "ready") out[id] = 0;
  return out;
}

/** Zoom to eyes for the open photo: the first face's eyes (lowest `face` present) to frame, or the reason the button is disabled. */
export function zoomToEyesState(tools: OpenTools | null, photoId: string): { eyes: EyeFact[] } | { reason: string } {
  if (tools === null || tools.photoId !== photoId) return { reason: EYE_WORDS.notPrepared };
  const eyes = readyEyes(tools);
  if (eyes !== null) {
    const face = firstFace(eyes);
    return face === null ? { reason: EYE_WORDS.noEyes } : { eyes: eyesOfFace(eyes, face) };
  }
  if (EYE_TOOLS.some((id) => tools.tools[id]?.state === "preparing")) return { reason: EYE_WORDS.preparing };
  if (EYE_TOOLS.some((id) => tools.tools[id]?.state === "failed" && tools.tools[id]?.message === EYE_WORDS.unreadable)) {
    return { reason: EYE_WORDS.unreadable };
  }
  return { reason: EYE_WORDS.notPrepared };
}

/**
 * The viewport framing the first face's eyes (firstFace) in a pane of `pane` device px: scale = min(COMPARE_LARGEST,
 * the scale fitting their union grown by 8 % of its longer side on every side); the pan (device px) that puts the
 * union's centre on the pane's centre. Null for an empty list.
 */
export function eyesViewport(eyes: readonly EyeFact[], pane: { width: number; height: number },
  photo: { width: number; height: number }): { scale: number; x: number; y: number } | null {
  const face = firstFace(eyes);
  if (face === null) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const eye of eyesOfFace(eyes, face)) {
    const [x, y, w, h] = boxPixels(eye, photo);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  const width = right - left, height = bottom - top;
  const margin = EYES_MARGIN * Math.max(width, height);
  const fit = Math.min(pane.width / (width + 2 * margin), pane.height / (height + 2 * margin));
  const scale = Math.min(COMPARE_LARGEST, fit);
  const centreX = (left + right) / 2, centreY = (top + bottom) / 2;
  return { scale, x: (photo.width / 2 - centreX) * scale, y: (photo.height / 2 - centreY) * scale };
}

/**
 * The photo window one pane shows, from the shared scale and pan (device px): photo coordinate of the pane's top-left
 * = (pane.width / 2 + pan.x − photo.width·scale / 2) / −scale and likewise for y; step 1 / scale. The pan is relative
 * to the pane, so the pane's own place does not move the window.
 */
export function paneWindow(pane: { x: number; y: number; width: number; height: number },
  photo: { width: number; height: number }, scale: number, pan: Pan): Window {
  return {
    x: (photo.width * scale / 2 - pane.width / 2 - pan.x) / scale,
    y: (photo.height * scale / 2 - pane.height / 2 - pan.y) / scale,
    step: 1 / scale,
    width: pane.width,
    height: pane.height,
  };
}
