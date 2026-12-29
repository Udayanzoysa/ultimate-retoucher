/**
 * Tracks which bundle request is current, so a slow response for an earlier image, tool, or retry can never
 * replace the preview of the request that superseded it. Request ids are positive and increase per panel.
 */
export type LoadState = { readonly latest: number };

export const initialLoad: LoadState = { latest: 0 };

/** Records that `requestId` has started. An older id never rolls the latest request back. */
export function nextLoad(state: LoadState, requestId: number): LoadState {
  return requestId > state.latest ? { latest: requestId } : state;
}

/** True only for the result of the latest started request. */
export function acceptResult(state: LoadState, requestId: number): boolean {
  return requestId > 0 && requestId === state.latest;
}
