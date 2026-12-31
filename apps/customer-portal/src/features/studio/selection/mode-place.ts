/** Where the choice of Standard or Premium stands on screen, and the real content round it, all in CSS pixels. */
export type Place = {
  /** Its top edge in the window. */
  y: number;
  /** The height of the part on top: a tool’s settings, or the overview. */
  top: number;
  /** From the start of the foot to the choice: the tools that are on. The free space above the foot is in none of these. */
  tools: number;
  /** From the choice to the end of the foot. */
  below: number;
};

/** How far the choice left its place, and so how far to scroll. A part of a pixel is no move. */
export function movedBy(before: Place, now: Place): number {
  const moved = now.y - before.y;
  return Math.abs(moved) < 0.5 ? 0 : moved;
}

/**
 * The place a press holds the choice in. The browser scrolls by whole pixels of the screen, so where the scale of the screen is
 * not a whole number, as at 125%, the choice can stand a part of a pixel beside the place the last press held it in. It is
 * held in that same place again, or these parts would add up. A choice that stands elsewhere is held from where it is.
 */
export function placeToHold<P extends Place>(last: Place | null, now: P): P {
  return last && !movedBy(last, now) ? { ...now, y: last.y } : now;
}

/**
 * Did the browser take the page’s scroll back, because the page got shorter than it was scrolled? Then the choice can
 * stand in its place by chance, while everything outside the panel moved.
 */
export function takenBack(before: number, now: number): boolean {
  return before - now >= 0.5;
}

/**
 * In one column all else stands above the panel. Is it out of sight: behind the photo that is pinned at the top of the
 * window, or above the window where none is pinned? A photo that goes with the page ends above the tools, and so hides nothing.
 */
export function outOfSight(panelTop: number, photoEnd: number): boolean {
  return panelTop <= Math.max(0, photoEnd);
}

/** Did the panel get another height? The photo beside it stands in the middle of that height, and its versions under it. */
export function otherHeight(before: number, now: number): boolean {
  return Math.abs(now - before) >= 0.5;
}

/** The least heights of the part on top and of the foot: neither the way to the choice nor what is below it gets shorter. */
export function keptHeights(before: Place, now: Place): { top: number; foot: number } {
  return { top: Math.max(0, before.top + before.tools - now.tools), foot: now.tools + before.below };
}

/** The size of the page’s layout. The bars of a phone’s browser come and go with the scroll and do not change it. */
export type Size = { width: number; height: number };

/** Did the window get another size, so that heights kept for the one before say nothing any more? */
export function otherSize(before: Size, now: Size): boolean {
  return now.width !== before.width || now.height !== before.height;
}

/** How much longer a page must get to be scrolled by `way` more, when its content ends at `end` in the window. */
export function missingRoom(way: number, windowHeight: number, end: number): number {
  return Math.max(0, way + windowHeight - end);
}
