import { useLayoutEffect, useReducer, useRef, useState } from "react";
import type { PhotoView, Result } from "../shared/contract.ts";
import { panelModel, RAW_WORDS, recipeFromModel } from "../shared/raw.ts";
import { settle } from "./app.tsx";
import type { RawControl } from "./raw-panel.tsx";
import { canPick, NeutralPick } from "./raw-pick.ts";

export type RawPickControl = {
  /** Pick mode is on for the open photo. */
  on: boolean;
  /** It can be on: the photo has a developed picture and its controls work. */
  can: boolean;
  /** The line on the photo while it is on. */
  line: string;
  toggle: () => void;
  end: () => void;
  /** A click on the picture, as parts 0..1 of it. */
  point: (x: number, y: number) => void;
  /**
   * What an export waits for: the changes of Camera RAW (`RawControl.flush`), then a point that is being read, whose answer
   * is a change too. A point that can't be used does not stop the export; a refused change does.
   */
  flush: () => Promise<Result<void>>;
};

/** Pick mode for the open photo. It ends by itself when the photo is left, can't be picked from, or `allowed` is false. */
export function useRawPick(photo: PhotoView | null, raw: RawControl, allowed: boolean): RawPickControl {
  const photoId = photo?.id ?? null;
  const latest = useRef(raw);
  latest.current = raw;
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [picks] = useState(() => new NeutralPick({
    ask: (id, x, y) => settle(window.retouch.rawNeutral(id, x, y)),
    // On the recipe as it is now: a slider may have moved while the engine was asked.
    picked: (wb) => {
      const { shown, change } = latest.current;
      const recipe = shown && recipeFromModel(panelModel(shown), { wb });
      if (recipe) change(recipe);
    },
    changed: redraw,
  }));
  const can = canPick(photo, raw.shown);
  const { now } = picks;
  const on = now !== null && now.photoId === photoId && can && allowed;
  useLayoutEffect(() => {
    if (now && !on) picks.end();
  });
  useLayoutEffect(() => () => picks.end(), []);
  return {
    on, can, line: now?.message ?? (now?.asking ? RAW_WORDS.pickReading : RAW_WORDS.pickLine),
    toggle: () => {
      if (photoId !== null && can) picks.toggle(photoId);
    },
    end: () => picks.end(),
    point: (x, y) => void picks.point(x, y),
    flush: async () => {
      const sent = await latest.current.flush();
      if (!sent.ok) return sent;
      await picks.answered();
      return latest.current.flush();
    },
  };
}
