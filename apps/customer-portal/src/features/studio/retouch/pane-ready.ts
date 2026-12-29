import type { Size } from "./eyes.ts";
import { clampView, fitView, type ViewState } from "./view-state.ts";

/** True only when both sides are above zero (NaN is not). */
export function hasArea(size: Size): boolean {
  return size.width > 0 && size.height > 0;
}

/** A view can be fitted, clamped, zoomed, panned or drawn only when the pane and the photo both have area. */
export function canShowView(pane: Size, photo: Size): boolean {
  return hasArea(pane) && hasArea(photo);
}

/** The view sent to the renderer: a stored view is clamped to this pane, else the photo is fitted to it. */
export function viewForPane(view: ViewState | null, photo: Size, pane: Size): ViewState {
  return view ? clampView(view, photo, pane) : fitView(photo, pane);
}
