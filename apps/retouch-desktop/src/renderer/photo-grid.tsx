import { useEffect, type RefObject } from "react";
import type { PhotoView } from "../shared/contract.ts";
import type { PickHow } from "./photo-selection.ts";
import { tileBadge } from "./tile-state.ts";

/** How many tiles a row of the grid holds (all of them in the strip under the open photo, which is one row). */
export function columnsOf(grid: HTMLElement | null): number {
  const tiles = grid ? [...grid.querySelectorAll<HTMLElement>("[role=option]")] : [];
  if (tiles.length === 0) return 1;
  const top = tiles[0]!.offsetTop;
  const first = tiles.findIndex((tile) => tile.offsetTop !== top);
  return first < 0 ? tiles.length : Math.max(1, first);
}

/**
 * The session's photos: a grid when no photo is open, a strip under the open photo. Click selects, Ctrl or Cmd +
 * click toggles, Shift + click selects a range, double-click opens. The keys are handled by the session view.
 */
export function PhotoGrid({ photos, selected, focusId, strip, gridRef, onPick, onOpen, onClear }: {
  photos: PhotoView[];
  selected: ReadonlySet<string>;
  focusId: string | null;
  strip: boolean;
  gridRef: RefObject<HTMLDivElement | null>;
  onPick: (id: string, how: PickHow) => void;
  onOpen: (id: string) => void;
  onClear: () => void;
}) {
  // The focused photo stays in view, and keeps the keyboard focus when the grid had it.
  useEffect(() => {
    const grid = gridRef.current;
    const tile = grid && focusId ? grid.querySelector<HTMLElement>(`[data-id="${focusId}"]`) : null;
    if (!grid || !tile) return;
    tile.scrollIntoView({ block: "nearest", inline: "nearest" });
    const active = document.activeElement;
    if (active === document.body || (active && grid.contains(active))) tile.focus({ preventScroll: true });
  }, [focusId, strip, gridRef]);

  const tabStop = focusId ?? photos[0]?.id;
  return (
    <div ref={gridRef} className={strip ? "photo-grid photo-strip" : "photo-grid"} role="listbox" aria-label="Photos"
      aria-multiselectable="true" aria-orientation={strip ? "horizontal" : undefined}
      onClick={(event) => { if (event.target === event.currentTarget) onClear(); }}>
      {photos.map((photo) => {
        const badge = tileBadge(photo);
        return (
          <div key={photo.id} role="option" className="tile" aria-label={photo.name} aria-selected={selected.has(photo.id)}
            data-id={photo.id} data-status={photo.status} tabIndex={photo.id === tabStop ? 0 : -1}
            title={photo.message ? `${photo.name} — ${photo.message}` : photo.name}
            onMouseDown={(event) => { if (event.shiftKey) event.preventDefault(); }}
            onClick={(event) => onPick(photo.id, { toggle: event.ctrlKey || event.metaKey, range: event.shiftKey, again: event.detail > 1 })}
            onDoubleClick={() => onOpen(photo.id)}>
            <div className="tile-picture">
              {photo.thumbUrl && <img src={photo.thumbUrl} alt="" draggable={false} loading="lazy" />}
              {selected.has(photo.id) && (
                <span className="tile-tick">
                  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
                    <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              )}
              {badge && <span className="tile-badge" data-tone={badge.tone}>{badge.text}</span>}
            </div>
            <span className="tile-name">{photo.name}</span>
          </div>
        );
      })}
    </div>
  );
}
