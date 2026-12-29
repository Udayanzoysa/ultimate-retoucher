"use client";

import { Crosshair, LoaderCircle, ScanLine, Sparkles, Undo2, X } from "lucide-react";
import { type CSSProperties, type KeyboardEvent, type MouseEvent, useEffect, useId, useRef, useState } from "react";
import { suggestBlemishes, type HealSpot, type StudioImage } from "./api";
import styles from "./spot-heal.module.css";
import studio from "./studio.module.css";

const coordinateLimit = 10_000;
const spotLimit = 64;
const zoomLevels = [1, 2, 3] as const;
const directions = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
} as const;

function position(value: number) {
  return Math.max(0, Math.min(coordinateLimit, Math.round(value)));
}

function mergeSpots(marked: HealSpot[], candidates: HealSpot[], width: number, height: number) {
  const shortest = Math.min(width, height);
  const merged = [...marked];
  for (const spot of candidates) {
    if (merged.length >= spotLimit) break;
    const overlaps = merged.some((mark) => Math.hypot(
      (spot.x - mark.x) * (width - 1) / shortest,
      (spot.y - mark.y) * (height - 1) / shortest,
    ) < spot.radius + mark.radius);
    if (!overlaps) merged.push(spot);
  }
  return merged;
}

type Suggestion = { spot: HealSpot; selected: boolean };
type SuggestionStatus = { kind: "loading" | "info" | "error"; text: string };

type SpotHealProps = {
  mode?: "blemish" | "fabric";
  source: StudioImage;
  spots: HealSpot[];
  disabled: boolean;
  canSave: boolean;
  saving: boolean;
  retry: boolean;
  error?: string;
  /** Overrides the primary button text (Fabric continues to the live preview instead of saving). */
  saveLabel?: string;
  /**
   * A Camera RAW photo's development stands in for its original: suggestions are asked for the photo (`imageId`) on
   * that development (`baseJobId`, its develop job), never on the RAW itself.
   */
  suggestBase?: { imageId: string; baseJobId: string };
  onChange: (spots: HealSpot[]) => void;
  onSave: () => void;
  onClose: () => void;
};

export function SpotHeal({
  mode = "blemish", source, spots, disabled, canSave, saving, retry, error, saveLabel, suggestBase, onChange, onSave, onClose,
}: SpotHealProps) {
  const [radius, setRadius] = useState(100);
  const [zoom, setZoom] = useState<1 | 2 | 3>(1);
  const [cursor, setCursor] = useState({ x: 5000, y: 5000 });
  const [photo, setPhoto] = useState<{ width: number; height: number } | null>(null);
  const [imageError, setImageError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [suggestionStatus, setSuggestionStatus] = useState<SuggestionStatus | null>(null);
  const suggestionRequest = useRef<AbortController | null>(null);
  const editor = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const guide = useId();
  const width = photo?.width || source.width || 4;
  const height = photo?.height || source.height || 3;
  const full = spots.length >= spotLimit;
  const canMark = Boolean(photo && !disabled && !full);
  const suggesting = suggestionStatus?.kind === "loading";
  const selectedSuggestions = suggestions.filter((candidate) => candidate.selected).map((candidate) => candidate.spot);
  const fabric = mode === "fabric";
  const refining = !fabric && source.kind === "output" && !suggestBase;
  const canSuggest = !fabric && (source.kind === "original" || Boolean(suggestBase));
  const title = fabric ? "Fabric Brush" : "Spot Heal";
  const action = fabric ? "Fabric Retouch" : title;
  const diameter = Math.max(2, Math.round(2 * radius * Math.min(width, height) / coordinateLimit));
  const stageWidth = `min(${zoom * 100}%, ${zoom * 55 * width / height}vh, ${zoom * 580 * width / height}px)`;

  useEffect(() => () => suggestionRequest.current?.abort(), []);
  useEffect(() => {
    if (!fabric) editor.current?.focus();
  }, [fabric]);

  async function findSuggestions() {
    if (!canSuggest || !canMark || suggestionRequest.current) return;
    const request = new AbortController();
    suggestionRequest.current = request;
    setSuggestions([]);
    setSuggestionStatus({ kind: "loading", text: "Looking for small blemishes…" });
    try {
      const { spots: candidates } = suggestBase
        ? await suggestBlemishes(suggestBase.imageId, request.signal, suggestBase.baseJobId)
        : await suggestBlemishes(source.id, request.signal);
      if (request.signal.aborted) return;
      const newSpots = mergeSpots(spots, candidates, width, height).slice(spots.length);
      setSuggestions(newSpots.map((spot) => ({ spot, selected: true })));
      setSuggestionStatus({
        kind: "info",
        text: newSpots.length ? "Review the numbered suggestions, then add the ones you want."
          : candidates.length ? "No new spots found outside your marks." : "No spots were suggested. You can mark them by hand.",
      });
    } catch {
      if (!request.signal.aborted) setSuggestionStatus({ kind: "error", text: "Spot suggestions couldn’t load. Try again or mark spots by hand." });
    } finally {
      if (suggestionRequest.current === request) suggestionRequest.current = null;
    }
  }

  function addSuggestions() {
    const next = mergeSpots(spots, selectedSuggestions, width, height);
    const count = next.length - spots.length;
    if (count) onChange(next);
    setSuggestions([]);
    setSuggestionStatus({
      kind: "info",
      text: count ? `Added ${count} ${count === 1 ? "spot" : "spots"}. Save Spot Heal to apply.` : "No new spots added.",
    });
  }

  function marker(spot: HealSpot): CSSProperties {
    return {
      left: `${spot.x / 100}%`, top: `${spot.y / 100}%`,
      width: `${spot.radius / 50 * Math.min(1, height / width)}%`,
    };
  }

  function addSpot(event: MouseEvent<HTMLButtonElement>) {
    if (!canMark) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const point = event.detail === 0 ? cursor : {
      x: position((event.clientX - bounds.left) * coordinateLimit / bounds.width),
      y: position((event.clientY - bounds.top) * coordinateLimit / bounds.height),
    };
    setCursor(point);
    onChange([...spots, { ...point, radius }]);
  }

  function moveCursor(event: KeyboardEvent<HTMLButtonElement>) {
    const direction = directions[event.key as keyof typeof directions];
    if (!direction || !canMark) return;
    event.preventDefault();
    const stage = event.currentTarget.getBoundingClientRect();
    const container = viewport.current;
    const step = event.shiftKey ? 20 : 4;
    const point = {
      x: position(cursor.x + direction[0] * step * coordinateLimit / stage.width),
      y: position(cursor.y + direction[1] * step * coordinateLimit / stage.height),
    };
    setCursor(point);
    if (!container) return;
    const view = container.getBoundingClientRect();
    const x = stage.left + stage.width * point.x / coordinateLimit;
    const y = stage.top + stage.height * point.y / coordinateLimit;
    if (x < view.left + 18) container.scrollLeft -= view.left + 18 - x;
    if (x > view.right - 18) container.scrollLeft += x - (view.right - 18);
    if (y < view.top + 18) container.scrollTop -= view.top + 18 - y;
    if (y > view.bottom - 18) container.scrollTop += y - (view.bottom - 18);
  }

  return (
    <section ref={editor} className={styles.editor} aria-label={`${title} editor`} tabIndex={fabric ? undefined : -1}>
      <div className={styles.top}>
        <div>
          <h2><Crosshair size={17} aria-hidden="true" /> {title}</h2>
          <p id={guide}>{fabric ? "Mark wrinkles on the garment. Use the arrow keys to aim and Enter to mark."
            : refining ? "Mark remaining blemishes on the edited photo. Use the arrow keys to aim and Enter to mark."
              : "Tap or click each spot. With a keyboard, use the arrow keys to aim and Enter to mark."}</p>
        </div>
        <button type="button" className={studio.iconButton} onClick={onClose} aria-label={`Close ${title} editor`}><X size={16} aria-hidden="true" /></button>
      </div>
      <div className={styles.controls}>
        <label className={styles.size}>Brush size <span>{diameter} px</span>
          <input type="range" min="20" max="500" step="5" value={radius} aria-valuetext={`${diameter} pixels across`}
            onChange={(event) => setRadius(Number(event.target.value))} disabled={disabled} />
        </label>
        <div className={styles.zoom} role="group" aria-label="Photo zoom">
          {zoomLevels.map((level) => (
            <button key={level} type="button" aria-pressed={zoom === level} onClick={() => setZoom(level)}>
              {level === 1 ? "Fit" : `${level}×`}
            </button>
          ))}
        </div>
      </div>
      <div ref={viewport} className={styles.viewport}>
        {imageError ? (
          <p className={studio.previewError} role="alert">{refining ? "Couldn’t load the edited photo." : "Couldn’t load the original photo."} <button type="button" onClick={() => {
            setImageError(false);
            setRevision((value) => value + 1);
          }}>Retry</button></p>
        ) : (
          <button type="button" className={styles.stage} style={{ width: stageWidth }} aria-label={fabric ? "Mark a wrinkle on the garment" : "Mark a blemish on the photo"}
            aria-describedby={guide} aria-disabled={!canMark} onClick={addSpot} onKeyDown={moveCursor}>
            {/* Private media needs the current portal session. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img key={revision} src={source.previewUrl} alt="" draggable={false}
              onLoad={(event) => setPhoto({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
              onError={() => { setPhoto(null); setImageError(true); }} />
            {spots.map((spot, index) => <span key={index} className={styles.marker} style={marker(spot)} aria-hidden="true" />)}
            {suggestions.map(({ spot, selected }, index) => <span key={index} className={styles.suggestionMarker}
              style={marker(spot)} data-selected={selected} aria-hidden="true">{index + 1}</span>)}
            {canMark && <span className={styles.cursor} style={marker({ ...cursor, radius })} aria-hidden="true" />}
          </button>
        )}
      </div>
      <div className={styles.actions}>
        <div className={styles.secondary}>
          <span className={styles.count} role="status">{spots.length} of {spotLimit} {fabric ? "patches" : "spots"} marked</span>
          {canSuggest && <button type="button" className={studio.secondaryButton} disabled={!canMark || suggesting}
            onClick={() => void findSuggestions()}>
            {suggesting ? <LoaderCircle size={15} aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}
            {suggesting ? "Finding spots…" : "Suggest spots"}
          </button>}
          <button type="button" className={studio.secondaryButton} disabled={disabled || !spots.length} onClick={() => onChange(spots.slice(0, -1))}>
            <Undo2 size={15} aria-hidden="true" />Undo
          </button>
          <button type="button" className={studio.secondaryButton} disabled={disabled || !spots.length} onClick={() => onChange([])}>Clear</button>
        </div>
        <button type="button" className={studio.primaryButton} disabled={!canSave || !photo || suggesting} onClick={onSave}>
          <ScanLine size={17} aria-hidden="true" />{saving ? "Saving…" : saveLabel ?? `${retry ? "Retry" : "Save"} ${action}`}
        </button>
      </div>
      {suggestionStatus && <p role={suggestionStatus.kind === "error" ? "alert" : "status"}
        className={suggestionStatus.kind === "error" ? studio.warning : styles.count}>{suggestionStatus.text}</p>}
      {suggestions.length > 0 && <div className={styles.suggestionActions}>
        <div className={styles.suggestionChoices} role="group" aria-label="Select suggested spots">
          {suggestions.map(({ selected }, index) => <button key={index} type="button" disabled={disabled}
            aria-pressed={selected} aria-label={`Spot suggestion ${index + 1}`}
            onClick={() => setSuggestions((current) => current.map((candidate, candidateIndex) =>
              candidateIndex === index ? { ...candidate, selected: !candidate.selected } : candidate))}>
            {index + 1}
          </button>)}
        </div>
        <button type="button" className={studio.secondaryButton} disabled={!canMark || !selectedSuggestions.length} onClick={addSuggestions}>
          Add selected spots
        </button>
        <button type="button" className={studio.secondaryButton} disabled={disabled}
          onClick={() => { setSuggestions([]); setSuggestionStatus(null); }}>Dismiss suggestions</button>
      </div>}
      {error && <p role="alert" className={studio.warning}>{error}</p>}
    </section>
  );
}
