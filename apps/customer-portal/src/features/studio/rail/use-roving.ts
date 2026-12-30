"use client";

import { useState, type FocusEventHandler, type KeyboardEventHandler } from "react";
import { rovingTarget, tabStop, type RovingKeys } from "./roving";

/** The key of a set’s item; undefined for anything else inside the set. */
function itemKey(target: EventTarget): string | undefined {
  return target instanceof HTMLElement ? target.dataset.roving : undefined;
}

/**
 * One Tab stop for a set of controls, and the arrow keys, Home and End inside it. The items are the elements with
 * `data-roving={key}` inside the element that gets the two handlers; each sets `tabIndex={key === stop ? 0 : -1}`.
 * `preferred`: the Tab stop until an item has had the focus.
 */
export function useRoving(keys: readonly string[], preferred: string | null, mode: RovingKeys): {
  stop: string | null;
  onKeyDown: KeyboardEventHandler<HTMLElement>;
  onFocus: FocusEventHandler<HTMLElement>;
} {
  const [focused, setFocused] = useState<string | null>(null);

  return {
    stop: tabStop(keys, focused, preferred),
    onFocus: (event) => {
      const key = itemKey(event.target);
      if (key !== undefined) setFocused(key);
    },
    onKeyDown: (event) => {
      // A key from anything else inside the set is that control’s own.
      if (itemKey(event.target) === undefined) return;
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-roving]")];
      const target = rovingTarget(event, items.findIndex((item) => item === event.target), items.length, mode);
      if (target === null) return;
      event.preventDefault();
      items[target].focus();
      // In a row that scrolls, the focused item comes whole into view.
      items[target].scrollIntoView({ block: "nearest", inline: "nearest" });
    },
  };
}
