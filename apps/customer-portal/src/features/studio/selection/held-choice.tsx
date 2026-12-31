"use client";

import { useLayoutEffect, useRef, type ComponentProps, type RefObject } from "react";
import { ProcessingChoice } from "../engine/processing-choice";
import { keptHeights, missingRoom, movedBy, otherHeight, otherSize, outOfSight, placeToHold, takenBack, type Place, type Size } from "./mode-place";

type Parts = { panel: HTMLElement; top: HTMLElement; foot: HTMLElement; choice: HTMLElement };

/** The place of the choice, with what the change of mode can take from it: the panel’s height and the page’s scroll. */
type Pressed = Place & { panelHeight: number; pageScroll: number };

function measure({ panel, top, foot, choice }: Parts): Pressed {
  const y = choice.getBoundingClientRect().top;
  const box = foot.getBoundingClientRect();
  return {
    y, top: top.getBoundingClientRect().height, tools: y - box.top, below: box.bottom - y,
    panelHeight: panel.getBoundingClientRect().height, pageScroll: document.documentElement.scrollTop,
  };
}

const layoutSize = (): Size => ({ width: document.documentElement.clientWidth, height: document.documentElement.clientHeight });

/** Where the photo ends in the window: in one column it is pinned at the top (studio.module.css). New batch has none. */
const photoEnd = () => document.querySelector('[data-sticky="true"]')?.getBoundingClientRect().bottom ?? 0;

/** Puts the choice back where it was pressed, before anything is painted. Gives what lets go of the heights it kept. */
function hold(parts: Parts, before: Pressed): (() => void) | undefined {
  const { panel, top, foot } = parts;
  const page = document.documentElement;
  // In one column the panel’s height moves nothing outside it.
  const oneColumn = getComputedStyle(panel).overflowY === "visible";
  const stays = () => {
    const now = measure(parts);
    return !movedBy(before, now) && !takenBack(before.pageScroll, now.pageScroll) && (oneColumn || !otherHeight(before.panelHeight, now.panelHeight));
  };
  if (stays()) return undefined;
  // In one column the panel does not scroll itself, so there the page does.
  const scroll = () => {
    for (const scroller of [panel, page]) scroller.scrollBy({ top: movedBy(before, measure(parts)), behavior: "instant" });
    return movedBy(before, measure(parts));
  };
  // In one column all else stands above the panel. Where nobody sees it, it may move: only the page is scrolled then,
  // nothing is kept, and no space is left empty.
  if (oneColumn && !scroll() && outOfSight(panel.getBoundingClientRect().top, photoEnd())) return undefined;
  const letGo = () => {
    for (const part of [top, foot]) part.style.removeProperty("min-height");
    panel.style.removeProperty("--kept-height");
  };
  const keep = (heights: ReturnType<typeof keptHeights>) => {
    top.style.minHeight = `${heights.top}px`;
    foot.style.minHeight = `${heights.foot}px`;
    return heights;
  };
  // With the height it had the panel keeps its place in the page, and what is new in it is scrolled inside it.
  panel.style.setProperty("--kept-height", `${before.panelHeight}px`);
  // Beside the photo, where only the panel got taller, nothing else has to be kept, and no space is left empty.
  if (!oneColumn && stays()) return letGo;
  // First every height as it was: then the scroll bar is there again too, beside which the tools that are on can need
  // a line more. Measured without it, that line would be added to the top part with every change.
  keep(keptHeights(before, before));
  const kept = keep(keptHeights(before, measure(parts)));
  page.scrollTo({ top: before.pageScroll, behavior: "instant" });
  // Where nothing is left to scroll, the room for it is made: above the choice, or at the end.
  const left = scroll();
  if (left < 0) top.style.minHeight = `${top.getBoundingClientRect().height - left}px`;
  if (left > 0) {
    const room = oneColumn ? missingRoom(left, page.clientHeight, panel.getBoundingClientRect().bottom) : left;
    foot.style.minHeight = `${kept.foot + room}px`;
    scroll();
  }
  return letGo;
}

/**
 * Standard or Premium in the Retouch panel. What stands round the choice changes with the mode, and the row that was
 * pressed stays where it is on screen, so that a second press lands on it again.
 */
export function HeldChoice({ view, top, foot, onChange, ...choice }: ComponentProps<typeof ProcessingChoice> & {
  /** What the part on top shows: a tool, or null for the overview. What was kept for one view goes with it. */
  view: string | null;
  /** The part on top, and the one under it that this choice is in. */
  top: RefObject<HTMLElement | null>;
  foot: RefObject<HTMLElement | null>;
}) {
  // Set by a press only: a mode that changes for another reason moves nothing.
  const pressed = useRef<Pressed | null>(null);
  // Where the last press held the choice.
  const held = useRef<Pressed | null>(null);

  function parts(): Parts | null {
    const [panel, set] = [foot.current?.closest("aside"), foot.current?.querySelector("fieldset")];
    return panel && set && top.current && foot.current ? { panel, top: top.current, foot: foot.current, choice: set } : null;
  }

  // Runs before the panel’s own effect, which goes to the title when the focus is not in the panel.
  useLayoutEffect(() => {
    const [on, before] = [parts(), pressed.current];
    pressed.current = null;
    if (!on || !before) return undefined;
    // Safari gives a radio button no focus on a mouse press.
    const radio = on.choice.querySelector<HTMLInputElement>("input:checked");
    if (radio !== document.activeElement) radio?.focus({ preventScroll: true });
    const letGo = hold(on, before);
    if (!letGo) return undefined;
    // In a window of another size the panel is as if it was just opened, and the next choice starts from there.
    const size = layoutSize();
    const resized = () => { if (otherSize(size, layoutSize())) end(); };
    const end = () => { removeEventListener("resize", resized); letGo(); };
    addEventListener("resize", resized);
    return end;
  }, [choice.value, view]);

  return (
    <ProcessingChoice {...choice} onChange={(mode) => {
      const on = parts();
      pressed.current = held.current = on && placeToHold(held.current, measure(on));
      onChange(mode);
    }} />
  );
}
