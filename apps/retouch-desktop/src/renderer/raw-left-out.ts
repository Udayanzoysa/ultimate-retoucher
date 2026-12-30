/** RAW photos that an export or an Apply leaves out because Camera RAW comes first: which ones, and what the window says. */
import type { PhotoView } from "../shared/contract.ts";

type RawPhoto = Pick<PhotoView, "status" | "rawWorkspace" | "raw">;

/** A usable RAW photo on which Open in Retoucher was never pressed: it can't be exported yet. */
export const newRaw = ({ status, rawWorkspace }: Omit<RawPhoto, "raw">): boolean => status === "ready" && rawWorkspace?.hasApplied === false;

/** What to do on the photo; the end of its tile's tooltip. */
export const NEW_RAW_HINT = "Open this photo and press Open in Retoucher to retouch or export it.";

/**
 * How many RAW photos are left out and what to do, or null for none. A button is named only when it is the next one on
 * every photo: Try again when they could not be developed (Open in Retoucher is switched off then), Open in Retoucher when
 * they are new. One that was in Retoucher before has others there (Apply RAW changes, Return without applying).
 */
export function leftOutLine(photos: readonly RawPhoto[]): string | null {
  if (photos.length === 0) return null;
  const one = photos.length === 1;
  const leftOut = one ? "1 RAW photo is left out." : `${photos.length} RAW photos are left out.`;
  const failed = photos.filter(({ raw }) => raw?.state === "failed").length;
  if (failed === photos.length) return `${leftOut} ${one ? "It could not be developed: open it" : "They could not be developed: open each one"} and press Try again.`;
  const next = failed > 0 ? "finish its Camera RAW step first" : photos.every(newRaw) ? "press Open in Retoucher first" : "finish its Camera RAW changes first";
  return `${leftOut} Open ${one ? "it" : "each one"} and ${next}.`;
}
