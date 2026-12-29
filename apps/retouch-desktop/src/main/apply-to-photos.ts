import { readCloudTools, turnsCloudToolOn } from "../shared/cloud-tools.ts";
import { copyTools, readRetouch, turnsToolOn } from "../shared/retouch.ts";
import { RetouchError } from "./errors.ts";
import { idArg, idsArg, invalidRequest } from "./ipc-args.ts";
import { newerTools, takesTools, type Library, type PhotoRow } from "./library.ts";
import { applyQuestion, type Question } from "./questions.ts";

const NEWER = "This photo’s tools were set in a newer version of Ultimate Retoucher, so they can’t be applied to other photos here. Update the app first.";

export type ApplyOptions = {
  library: Library;
  /** Throws when there is no valid licence. */
  requireValid: () => void;
  /** Shows the question; true for its button 0. */
  agrees: (question: Question) => Promise<boolean>;
};

/**
 * Apply to all or to the selected photos: gives the tools of one photo to others, after one question. As for one photo,
 * only turning a tool on needs the licence. `changed` is 0 when the customer says no.
 */
export async function applyToPhotos({ library, requireValid, agrees }: ApplyOptions, from: unknown, to: unknown): Promise<{ changed: number }> {
  const fromId = idArg(from);
  const toIds = idsArg(to);
  const find = (id: string): PhotoRow => {
    const photo = library.photo(id);
    if (!photo) throw invalidRequest();
    return photo;
  };
  const read = ({ settings }: PhotoRow) => ({ retouch: readRetouch(settings.retouch).settings, cloud: readCloudTools(settings.cloudTools) });
  const open = find(fromId);
  const source = read(open);
  const targets = toIds.map(find).filter((photo) => photo.id !== fromId && takesTools(photo));
  // Its tools read as off here, and would turn off every other photo's.
  if (newerTools(open)) throw new RetouchError("newer_settings", NEWER);
  if (targets.length === 0) throw new RetouchError("nothing_ready", "None of those photos is ready, so nothing was changed.");
  const turnsOn = targets.map(read).some(({ retouch, cloud }) =>
    turnsToolOn(retouch, copyTools(source.retouch, retouch)) || turnsCloudToolOn(cloud, source.cloud));
  if (turnsOn) requireValid();
  if (!(await agrees(applyQuestion(targets.length)))) return { changed: 0 };
  return { changed: library.applySelection(fromId, toIds) };
}
