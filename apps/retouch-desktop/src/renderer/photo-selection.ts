/** Which photos are selected, and how clicks and opening a photo change that. Pure, free of React. */

/** The selected photos, the photo a Shift range starts from, and the photo the keys move from. */
export type Selection = {
  ids: ReadonlySet<string>; anchor: string | null; focus: string | null;
  /** The selection a plain click on one of its photos just took away: a double-click gives it back. */
  before?: ReadonlySet<string>;
};
/** `again`: the second click of a double-click. */
export type PickHow = { toggle: boolean; range: boolean; again: boolean };
type Photos = readonly { id: string }[];

export const NOTHING: Selection = { ids: new Set(), anchor: null, focus: null };
export const only = (id: string): Selection => ({ ids: new Set([id]), anchor: id, focus: id });

/** The ids from `a` to `b` in the session's order, both included. */
export function range(photos: Photos, a: string, b: string): Set<string> {
  const from = photos.findIndex((photo) => photo.id === a);
  const to = photos.findIndex((photo) => photo.id === b);
  if (from < 0 || to < 0) return new Set([b]);
  return new Set(photos.slice(Math.min(from, to), Math.max(from, to) + 1).map((photo) => photo.id));
}

/** A click on a photo: selects it alone, or with Ctrl or Cmd adds or takes it away, or with Shift selects a range. */
export function picked(now: Selection, photos: Photos, id: string, how: PickHow): Selection {
  if (how.range && now.anchor) {
    const ids = range(photos, now.anchor, id);
    if (how.toggle) for (const old of now.ids) ids.add(old);
    return { ids, anchor: now.anchor, focus: id };
  }
  if (how.toggle) {
    const ids = new Set(now.ids);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    return { ids, anchor: id, focus: id };
  }
  const before = how.again ? now.before : now.ids;
  return before && before.size > 1 && before.has(id) ? { ...only(id), before } : only(id);
}

/** The photo is opened: a selection it is part of stays, so tools can be applied to it; else the photo is selected alone. */
export function opened(now: Selection, id: string, byDoubleClick = false): Selection {
  const ids = byDoubleClick && now.before ? now.before : now.ids;
  return ids.has(id) ? { ids, anchor: id, focus: id } : only(id);
}
