/** Apply to all and to selected photos: which photos are meant, and what the panel says before and afterwards. */
import { MOST_ITEMS, type PhotoView } from "../shared/contract.ts";
import { leftOutLine } from "./raw-left-out.ts";

const photoCount = (n: number) => (n === 1 ? "1 photo" : `${n} photos`);
const TOO_MANY = `Tools can be applied to at most ${MOST_ITEMS.toLocaleString("en-US")} photos at once. Select fewer photos.`;

/**
 * `ids`: the photos that will change; `asked`: how many were meant; `refusal`: why it can't be done for so many, or null;
 * `leftOut`: how many RAW photos are left out because they are still in Camera RAW, and what to do, or null.
 */
export type ApplyTargets = { ids: string[]; asked: number; refusal: string | null; leftOut: string | null };

/** The session's other photos (`selected` null), or the selected ones: those that can take the tools, as the main process has it. */
export function applyTargets(photos: readonly Pick<PhotoView, "id" | "takesTools" | "status" | "rawWorkspace" | "raw">[], openId: string, selected: ReadonlySet<string> | null): ApplyTargets {
  const targets = photos.filter((photo) => photo.id !== openId && (selected === null || selected.has(photo.id)));
  const ids = targets.filter((photo) => photo.takesTools).map((photo) => photo.id);
  const inRaw = targets.filter((photo) => photo.status === "ready" && !photo.takesTools && photo.rawWorkspace?.editing);
  return { ids, asked: targets.length, refusal: ids.length > MOST_ITEMS ? TOO_MANY : null, leftOut: leftOutLine(inRaw) };
}

/** The button for the selected photos: the number is the one the question asks about, so without the open photo. */
export const selectedLabel = ({ ids }: ApplyTargets): string => `Apply to selected photos (${ids.length})`;

export function appliedLine(asked: number, changed: number): string {
  const skipped = asked - changed;
  const done = `Applied to ${photoCount(changed)}.`;
  return skipped > 0 ? `${done} ${photoCount(skipped)} ${skipped === 1 ? "was" : "were"} skipped.` : done;
}
