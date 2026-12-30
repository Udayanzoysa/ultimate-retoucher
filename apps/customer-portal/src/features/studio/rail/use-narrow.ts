"use client";

import { useSyncExternalStore } from "react";

// The Studio’s one-column layout, as its style sheets have it.
const narrowWindow = "(max-width: 767px)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(narrowWindow);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** Whether the Studio is in its one-column layout. False on the server and until the page has loaded in the browser. */
export function useNarrow(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(narrowWindow).matches, () => false);
}
