import type { PhotoView } from "../shared/contract.ts";
import { LIGHT_KEYS, panelModel, RAW_WORDS, sameRecipe, sameWhiteBalance, type RawRecipe, type RawSettings } from "../shared/raw.ts";
import { sameCurve } from "../shared/raw-curve.ts";
import { sameStageC } from "../shared/raw-stage-c.ts";
import { sameStageBColor } from "../shared/raw-stage-b-color.ts";

const FORMAT_NAMES: Record<string, string> = { jpeg: "JPEG", png: "PNG", webp: "WebP", tiff: "TIFF", psd: "PSD", urxm: "URXM" };

/** "Camera RAW (CR3)" from the photo's name for format raw; the known names otherwise; the format upper-cased when unknown. */
export function formatName(format: string, name: string): string {
  if (format === "raw") {
    const dot = name.lastIndexOf(".");
    const type = dot >= 0 ? name.slice(dot + 1).toUpperCase() : "";
    return type ? `Camera RAW (${type})` : "Camera RAW";
  }
  return FORMAT_NAMES[format] ?? format.toUpperCase();
}

/** Whether the view still waits for the developed picture: the state is provisional or developing. */
export function developing(raw: RawSettings | null): boolean {
  return raw !== null && (raw.state === "provisional" || raw.state === "developing");
}

/** The section's status line: "Developing…" while provisional or developing, the message when failed, null when ready. */
export function rawLine(raw: RawSettings | null): { text: string; problem: boolean } | null {
  if (!raw) return null;
  if (developing(raw)) return { text: RAW_WORDS.developing, problem: false };
  if (raw.state === "failed") return { text: raw.message ?? RAW_WORDS.developFailed, problem: true };
  return null;
}

/** A recipe the user has changed and that has not come back in the state yet. */
export type RawEdit = { photoId: string; recipe: RawRecipe };

/**
 * What the controls show: the stored settings, with this photo's edit in place of the recipe. What the engine reported is
 * shown only as far as it is right for that recipe too, by the same rules as `Importer.setRecipe`.
 */
export function settingsShown(edit: RawEdit | null, photo: PhotoView): RawSettings | null {
  const { raw } = photo;
  if (!raw || !edit || edit.photoId !== photo.id) return raw;
  const { recipe } = edit;
  return {
    ...raw, recipe, newer: false, wb: sameWhiteBalance(raw.recipe, recipe) ? raw.wb : null,
    upgradeExposure: sameRecipe(raw.recipe, recipe) ? raw.upgradeExposure : null,
    profileFallback: raw.profileFallback && raw.recipe.profile === recipe.profile,
  };
}

/**
 * Whether a slider's edit shows the numbers of the stored settings, so the drag is back at its start. The mode is not
 * asked: a drag makes As shot into Custom, and back at the numbers of As shot it is As shot again.
 */
export function backAtStart(edit: RawEdit, photo: PhotoView): boolean {
  const shown = settingsShown(edit, photo);
  if (!photo.raw || !shown) return false;
  const [now, stored] = [panelModel(shown), panelModel(photo.raw)];
  return !stored.waiting && now.profile === stored.profile && now.temp === stored.temp && now.tint === stored.tint
    && LIGHT_KEYS.every((key) => now.light[key] === stored.light[key])
    && now.saturation === stored.saturation && sameCurve(now.curve, stored.curve)
    && sameStageC(now.stageC ?? {}, stored.stageC ?? {}) && sameStageBColor(now.stageB ?? {}, stored.stageB ?? {});
}

/** Whether the picture is made with Neutral: chosen, or in place of a profile this camera does not have. */
export const usesNeutral = (raw: RawSettings): boolean => !raw.newer && (raw.recipe.profile === "neutral" || raw.profileFallback);

/** How long the controls wait after the last change before the recipe is sent. */
export const DEBOUNCE_MS = 300;

/** A timer for `fn`: `call` runs it after `ms` of quiet (each call starts the wait again), `now` runs it at once, `cancel` drops it. */
export function later(fn: () => void, ms: number): { call: () => void; now: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    call: () => {
      cancel();
      timer = setTimeout(() => {
        timer = null;
        fn();
      }, ms);
    },
    now: () => {
      cancel();
      fn();
    },
    cancel,
  };
}
