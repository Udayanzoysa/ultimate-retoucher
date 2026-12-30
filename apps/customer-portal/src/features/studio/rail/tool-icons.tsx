import type { ReactNode } from "react";

// The glyphs of the PC app’s rail, by the id the server sends for a tool; `raw` is the Camera RAW view.
const glyphs = new Map<string, ReactNode>([
  ["raw", <><circle cx="12" cy="12" r="9"/><path d="m8 4 5 8m5-6-5 9m8-2-10 1m4 6-5-8m-4 6 4-9M3 11l10-1"/></>],
  ["heal", <><rect x="3" y="8" width="18" height="8" rx="4" transform="rotate(-45 12 12)"/><path d="m9 9 6 6m0-6-6 6"/></>],
  ["mattifier", <path d="M12 3c2 4 6 7 6 11a6 6 0 0 1-12 0c0-4 4-7 6-11Zm-3 12c0 2 1 3 3 3"/>],
  ["dodgeBurn", <><circle cx="12" cy="12" r="5"/><path d="M12 7v10m0-14v1m0 16v1M3 12h1m16 0h1M5 5l1 1m12 12 1 1m0-14-1 1M6 18l-1 1"/></>],
  ["volume", <path d="M4 20h16M5 16c3-10 11-10 14 0M8 11V5m8 6V5"/>],
  ["skinTone", <><circle cx="12" cy="12" r="8"/><path d="M12 4v16m-4-3 8-10"/></>],
  ["eyeVessels", <path d="M2 12s4-5 10-5 10 5 10 5-4 5-10 5-10-5-10-5Zm8 0h4"/>],
  ["eyeBrilliance", <path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>],
  ["whiteTeeth", <path d="M5 8c0-4 4-5 7-3 3-2 7-1 7 3 0 3-2 4-3 10-1 3-3 2-3-1s-2-3-2 0-2 4-3 1c-1-6-3-7-3-10Z"/>],
  ["fabric", <path d="m8 4-5 3 2 5 3-1v9h8v-9l3 1 2-5-5-3c-1 3-7 3-8 0Z"/>],
  ["cleanBackdrop", <><rect x="4" y="4" width="16" height="16" rx="2"/><path d="m4 16 5-5 4 4 3-3 4 4m-5-8h1"/></>],
]);
const otherGlyph = <><circle cx="12" cy="12" r="8"/><path d="M12 8v8m-4-4h8"/></>;

/** A rail entry’s icon. A tool this page has no glyph for gets a neutral one. */
export function ToolIcon({ id }: { id: string }) {
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{glyphs.get(id) ?? otherGlyph}</svg>;
}
