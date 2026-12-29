/**
 * The hand modes on the photo (spec §6): what a press, a key or a stroke means. Pure, free of React and of the bridge;
 * `photo-view.tsx` and `session-view.tsx` use it.
 */
import type { Result } from "../shared/contract.ts";
import type { ShowMode } from "../shared/retouch-formula.ts";
import { FABRIC_MARKS, HAND_SPOTS, roundCircle, type RetouchSettings, type ToolId } from "../shared/retouch.ts";
import {
  addCircle, BRUSH_LARGEST, BRUSH_SMALLEST, markRadius, markRange, removeNearest, scaleSize, spotRadius, spotRange,
  type HandMode, type HandSizes,
} from "./marks.ts";

type Mode = Exclude<HandMode, null>;
/** The modes that add round spots or marks with a click. */
export type ClickMode = "heal" | "fabric";
type Point = { x: number; y: number };
/** Where the photo is on the screen (CSS pixels), as `getBoundingClientRect` gives it: zoom and pan included. */
export type ScreenBox = { left: number; top: number; width: number; height: number };

/** The tool each hand mode belongs to. */
export const HAND_TOOL: Record<Mode, ToolId> = { heal: "heal", brush: "volume", erase: "volume", fabric: "fabric" };

/** A press that moves this far (screen pixels) from where it began is a drag, not a click. */
export const CLICK_TRAVEL = 4;
export function isDrag(from: Point, to: Point): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= CLICK_TRAVEL;
}

/** The screen-copy pixel (`width` × `height`) under the pointer, or null when the pointer is not on the photo. */
export function pixelUnder(x: number, y: number, box: ScreenBox, width: number, height: number): [number, number] | null {
  const u = x - box.left;
  const v = y - box.top;
  if (!(box.width > 0 && box.height > 0 && u >= 0 && u <= box.width && v >= 0 && v <= box.height)) return null;
  return [Math.min(width - 1, Math.floor((u * width) / box.width)), Math.min(height - 1, Math.floor((v * height) / box.height))];
}

/** The pointer in mask pixels (continuous, 0 at the photo's left and top edge), also outside the photo. */
export function maskPoint(x: number, y: number, box: ScreenBox, width: number, height: number): [number, number] {
  return [((x - box.left) * width) / box.width, ((y - box.top) * height) / box.height];
}

/** The brush's radius in mask pixels: half its Size (screen pixels) at the scale the photo is shown. */
export function brushRadius(size: number, shownWidth: number, maskWidth: number): number {
  return (size / 2) * (maskWidth / shownWidth);
}

/** A new spot's or mark's radius, as a fraction of the shorter side, from its size in photo pixels (or the starting size). */
export function circleRadius(mode: ClickMode, sizes: HandSizes, photoWidth: number, photoHeight: number): number {
  if (mode === "heal") return spotRadius(sizes.spot ?? spotRange(photoWidth, photoHeight).start, photoWidth, photoHeight);
  return markRadius(sizes.mark ?? markRange(photoWidth, photoHeight).start, photoWidth, photoHeight);
}

/** The circle cursor's diameter in CSS pixels on the photo shown `shownWidth` × `shownHeight`. */
export function cursorSize(mode: Mode, sizes: HandSizes, photoWidth: number, photoHeight: number, shownWidth: number, shownHeight: number): number {
  if (mode === "brush" || mode === "erase") return sizes.brush;
  return 2 * circleRadius(mode, sizes, photoWidth, photoHeight) * Math.min(shownWidth, shownHeight);
}

/** `[` and `]`: the current mode's size 15% smaller or larger, by at least one pixel, within its range. */
export function stepSize(mode: Mode, sizes: HandSizes, photoWidth: number, photoHeight: number, way: "smaller" | "larger"): HandSizes {
  if (mode === "heal") {
    const range = spotRange(photoWidth, photoHeight);
    return { ...sizes, spot: scaleSize(sizes.spot ?? range.start, way, range.min, range.max) };
  }
  if (mode === "fabric") {
    const range = markRange(photoWidth, photoHeight);
    return { ...sizes, mark: scaleSize(sizes.mark ?? range.start, way, range.min, range.max) };
  }
  return { ...sizes, brush: scaleSize(sizes.brush, way, BRUSH_SMALLEST, BRUSH_LARGEST) };
}

/** The settings with one more hand spot or Fabric mark (rounded as the app stores them), or null at the limit. */
export function withCircle(settings: RetouchSettings, mode: ClickMode, x: number, y: number, r: number): RetouchSettings | null {
  const circle = roundCircle(x, y, r);
  if (mode === "heal") {
    const hand = addCircle(settings.heal.hand, circle, HAND_SPOTS);
    return hand && { ...settings, heal: { ...settings.heal, hand } };
  }
  const marks = addCircle(settings.fabric.marks, circle, FABRIC_MARKS);
  return marks && { ...settings, fabric: { ...settings.fabric, marks } };
}

/** The settings without the spot or mark nearest the point under it (`width` × `height`: the screen copy), or null. */
export function withoutCircle(settings: RetouchSettings, mode: ClickMode, x: number, y: number, width: number, height: number): RetouchSettings | null {
  if (mode === "heal") {
    const hand = removeNearest(settings.heal.hand, x, y, width, height);
    return hand && { ...settings, heal: { ...settings.heal, hand } };
  }
  const marks = removeNearest(settings.fabric.marks, x, y, width, height);
  return marks && { ...settings, fabric: { ...settings.fabric, marks } };
}

export type KeyLike = { key: string; code: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean };

/**
 * `[` makes the size smaller and `]` larger: the character, also typed with AltGr (Ctrl + Alt on Windows), or on a
 * layout whose bracket keys type something else, the keys in their place. Ctrl, Cmd or Alt alone with them is not this.
 */
export function sizeKey(e: KeyLike): "smaller" | "larger" | null {
  if (e.metaKey || e.ctrlKey !== e.altKey) return null;
  if (e.key === "[") return "smaller";
  if (e.key === "]") return "larger";
  if (e.ctrlKey || e.shiftKey) return null;
  return e.code === "BracketLeft" ? "smaller" : e.code === "BracketRight" ? "larger" : null;
}

/** The Show changes shortcut, shown in its tooltip. No other key of the window uses it. */
export const SHOW_CHANGES_KEY = "C";
/** C alone; on a layout without Latin letters, the key in the C place. */
export function isShowChangesKey(e: KeyLike): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  const letter = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.code === "KeyC" ? "c" : "";
  return letter === "c";
}

/** Where the focus is, for held Space: where text is typed, on a control Space presses (a button, a switch, a list), or elsewhere. */
export type SpaceFocus = "types" | "presses" | "other";
/**
 * True when held Space shows Before. Typed text always keeps its Space; a control Space presses keeps it too, except in
 * a hand mode (spec §6: Space held still shows Before), where the mouse works on the photo and the control focused last
 * (the tool's name, its switch, a mode button) would otherwise end the mode.
 */
export function spaceShowsBefore(focus: SpaceFocus, handMode: boolean): boolean {
  return focus === "other" || (focus === "presses" && handMode);
}

/** What Show changes tints: the expanded tool (every tool when none is), darkening what Brush or Erase painted away. */
export function showModeOf(on: boolean, expanded: ToolId | null, mode: HandMode): ShowMode | null {
  return on ? { tool: expanded, brush: mode === "brush" || mode === "erase" } : null;
}

// ------------------------------------------------------------------ saving strokes

/** An 8-bit Volume mask, 255 = the effect is on. */
export type MaskData = { width: number; height: number; data: Uint8Array };
/** One finished stroke of one photo: its id (in the order strokes end), the mask it began from (null: none) and the mask it made. */
export type StrokeJob = { id: number; photoId: string; from: MaskData | null; mask: MaskData };
export type StrokeOutcome = { ok: true; name: string | null } | { ok: false };
type Hear = (job: StrokeJob, outcome: StrokeOutcome) => void;

/** The mask's bytes as one ArrayBuffer of their own, for the bridge. */
export function maskBytes(data: Uint8Array): ArrayBuffer {
  return data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? (data.buffer as ArrayBuffer) : data.slice().buffer;
}

/**
 * Saves finished strokes one after another, in the order they ended, so each later stroke (painted on the earlier
 * one's result) is saved after it. One queue serves the whole session view, so a stroke goes on saving when its photo
 * is left or closed.
 * - Each outcome is heard once: first by the listeners (the photo view's drawer), then by `done` (the settings).
 * - A failed save (or one that throws) is reported, and that photo's strokes still waiting are dropped: they were
 *   painted on the failed one. Strokes added afterwards are saved as usual.
 * - `drop(photoId)` forgets the photo's strokes, when its mask comes from elsewhere (↺ All, a refused change): the
 *   save in flight is not reported and the waiting ones are not saved.
 * - `whenIdle` runs Undo and Redo only once every stroke is saved and is an Undo step (spec §6: each stroke is one
 *   step). A failure, or strokes dropped, cancel what waits: the stroke it was meant for is gone already.
 */
export class StrokeQueue {
  private chain: Promise<void> = Promise.resolve();
  private next = 1;
  /** Strokes added and neither reported nor dropped, oldest first. */
  private jobs: StrokeJob[] = [];
  private waiting: (() => void)[] = [];
  private readonly listeners = new Set<Hear>();
  private readonly save: (photoId: string, mask: MaskData) => Promise<Result<string | null>>;
  private readonly done: Hear;

  constructor(save: (photoId: string, mask: MaskData) => Promise<Result<string | null>>, done: Hear) {
    this.save = save;
    this.done = done;
  }

  /** Queues a finished stroke for saving; it is given its id. */
  add(stroke: Omit<StrokeJob, "id">): StrokeJob {
    const job: StrokeJob = { ...stroke, id: this.next++ };
    this.jobs.push(job);
    // A listener or `done` that throws must not stop the strokes after it.
    this.chain = this.chain.then(() => this.run(job)).catch((error: unknown) => {
      console.error("A Portrait Volume stroke could not be finished:", error);
    });
    return job;
  }

  /** How many strokes (of one photo, or of all) are still to be saved. */
  pending(photoId?: string): number {
    return photoId === undefined ? this.jobs.length : this.queued(photoId).length;
  }

  /** The photo's strokes still to be saved, oldest first: each was painted on the one before. */
  queued(photoId: string): StrokeJob[] {
    return this.jobs.filter((job) => job.photoId === photoId);
  }

  /** Hears each outcome before `done` does; returns how to stop. */
  listen(hear: Hear): () => void {
    this.listeners.add(hear);
    return () => {
      this.listeners.delete(hear);
    };
  }

  /** Runs `run` now when no stroke is waiting to be saved, else once the last one is reported (in the order asked). */
  whenIdle(run: () => void): void {
    this.waiting.push(run);
    if (this.jobs.length === 0) this.flush();
  }

  drop(photoId: string): void {
    const before = this.jobs.length;
    this.jobs = this.jobs.filter((job) => job.photoId !== photoId);
    if (this.jobs.length !== before) this.waiting = [];
  }

  private flush(): void {
    const runs = this.waiting;
    this.waiting = [];
    for (const run of runs) run();
  }

  private async run(job: StrokeJob): Promise<void> {
    if (!this.jobs.includes(job)) return;
    let result: Result<string | null>;
    try {
      result = await this.save(job.photoId, job.mask);
    } catch {
      result = { ok: false, code: "unexpected", message: "" };
    }
    if (!this.jobs.includes(job)) return;
    this.jobs = this.jobs.filter((other) => other !== job);
    let outcome: StrokeOutcome = { ok: true, name: result.ok ? result.value : null };
    if (!result.ok) {
      outcome = { ok: false };
      this.drop(job.photoId);
      this.waiting = [];
    }
    try {
      for (const hear of [...this.listeners]) hear(job, outcome);
      this.done(job, outcome);
    } finally {
      if (this.jobs.length === 0) this.flush();
    }
  }
}

// ------------------------------------------------------------------ what the drawer shows

/**
 * The Volume mask the drawer shows for the photo shown (null: none, M = 1), whether it is still being loaded, and the
 * strokes painted into it since (their ids, oldest first, each on the one before).
 */
export type Paint = { photoId: string; mask: MaskData | null; loading: boolean; strokes: readonly number[] };
/** Which settings mask name the drawer stands for, for which photo and which drawer. */
export type MaskHeld = { photoId: string; name: string | null; round: number };
/**
 * What the drawer does when the photo, its mask name or the drawer changes: keep what it shows; show the photo's
 * strokes still being saved (`paint`); or load the name. `drop`: the name came from elsewhere for the photo shown,
 * so its strokes still being saved are dropped.
 */
export type MaskPlan = { kind: "keep" } | { kind: "show"; drop: false; paint: Paint } | { kind: "load"; drop: boolean };

/** The paint once `job` (painted on `paint`) has ended. */
export function paintedOn(paint: Paint, job: StrokeJob): Paint {
  return { photoId: job.photoId, mask: job.mask, loading: false, strokes: [...paint.strokes, job.id] };
}

/**
 * True when the drawer shows `job`'s mask, or a stroke painted on it: once `job` is saved, the settings may name its
 * mask without loading it. Never for a mask loaded from the settings, one still loading, or another photo.
 */
export function claims(paint: Paint | null, job: StrokeJob): boolean {
  return paint !== null && paint.photoId === job.photoId && !paint.loading && paint.strokes.includes(job.id);
}

/** After `job` failed to save: the paint without it and the strokes painted on it (its `from`), or null when the drawer doesn't show it. */
export function takenBack(paint: Paint | null, job: StrokeJob): Paint | null {
  if (!claims(paint, job)) return null;
  return { photoId: job.photoId, mask: job.from, loading: false, strokes: paint!.strokes.slice(0, paint!.strokes.indexOf(job.id)) };
}

/**
 * What the drawer does for `photoId` and its settings' mask `name` with drawer `round`, given what it stood for
 * (`held`) and the photo's strokes still being saved (`queued`, oldest first). Coming back to a photo, or a new
 * drawer, shows the newest queued stroke rather than the older name: the saves will name it.
 */
export function planMask(held: MaskHeld | null, photoId: string, name: string | null, round: number, queued: readonly StrokeJob[]): MaskPlan {
  const samePhoto = held !== null && held.photoId === photoId;
  if (samePhoto && held.name === name && held.round === round) return { kind: "keep" };
  if (samePhoto && held.name !== name) return { kind: "load", drop: true };
  const mine = queued.filter((job) => job.photoId === photoId);
  const newest = mine.at(-1);
  if (!newest) return { kind: "load", drop: false };
  return { kind: "show", drop: false, paint: { photoId, mask: newest.mask, loading: false, strokes: mine.map((job) => job.id) } };
}
