import type { PhotoView, Result } from "../shared/contract.ts";
import { framingOf } from "../shared/raw-stage-c.ts";
import { panelModel, type RawSettings, type WbValue } from "../shared/raw.ts";
import type { HandMode } from "./marks.ts";
import type { PanelRow } from "./retouch-panel.tsx";

/** Pick mode of Camera RAW: a click on a neutral area of the photo gives the colour temperature. The rules, without React. */

/** What pick mode shows: the question on its way, or why the last point could not be used. */
export type RawPick = { photoId: string; asking: boolean; message: string | null };

/** The pointer's place in the picture as parts 0..1 of its box from the left and the top; null off the picture. */
export function pickPoint(clientX: number, clientY: number, box: { left: number; top: number; width: number; height: number }): { x: number; y: number } | null {
  const x = (clientX - box.left) / box.width;
  const y = (clientY - box.top) / box.height;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}

/** Whether the RAW controls have a developed screen image to sample. */
export function canSampleRawScreen(photo: PhotoView | null, shown: RawSettings | null): boolean {
  if (photo?.status !== "ready" || !photo.screenUrl || !shown || shown.recipeKey === null) return false;
  return shown.state !== "provisional" && shown.state !== "failed" && !panelModel(shown).waiting;
}

/** Neutral white balance samples original sensor coordinates. */
export function canPick(photo: PhotoView | null, shown: RawSettings | null): boolean {
  return shown !== null && canSampleRawScreen(photo, shown) && Object.keys(framingOf(shown.recipe)).length === 0;
}

/**
 * Whether the session allows pick mode: the Camera RAW row is open in the panel (`row`), and neither a hand mode nor
 * Compare is on. The licence is not asked: developing a RAW stays usable while it locks the tools.
 */
export function pickAllowed({ row, panelHidden, handMode, compare }: { row: PanelRow | null; panelHidden: boolean; handMode: HandMode; compare: boolean }): boolean {
  return row === "raw" && !panelHidden && handMode === null && !compare;
}

export class NeutralPick {
  private pick: RawPick | null = null;
  /** Who waits for the question on its way. */
  private waiters: (() => void)[] = [];
  private readonly ask: (photoId: string, x: number, y: number) => Promise<Result<WbValue>>;
  private readonly picked: (wb: WbValue) => void;
  private readonly changed: () => void;

  /** `ask` asks the main process; `picked` gets a neutral point of the photo that is still open; `changed`: `now` is another one. */
  constructor(o: { ask: (photoId: string, x: number, y: number) => Promise<Result<WbValue>>; picked: (wb: WbValue) => void; changed: () => void }) {
    this.ask = o.ask;
    this.picked = o.picked;
    this.changed = o.changed;
  }

  /** Pick mode, or null when it is off. */
  get now(): RawPick | null {
    return this.pick;
  }

  /** The button: on for this photo, or off again. */
  toggle(photoId: string): void {
    this.set(this.pick?.photoId === photoId ? null : { photoId, asking: false, message: null });
  }

  end(): void {
    this.set(null);
  }

  /** A click at this part of the picture. Ignored while a question is on its way; an answer that comes after pick mode ended is not used. */
  async point(x: number, y: number): Promise<void> {
    if (!this.pick || this.pick.asking) return;
    const { photoId } = this.pick;
    const asked: RawPick = { photoId, asking: true, message: null };
    this.set(asked);
    const result = await this.ask(photoId, x, y);
    if (this.pick !== asked) return; // ended meanwhile, perhaps started again, perhaps on another photo
    if (!result.ok) {
      this.set({ photoId, asking: false, message: result.message });
      return;
    }
    this.set(null);
    this.picked(result.value);
  }

  /**
   * Resolves once no question is on its way that can still be used: after `picked` or the reason why not, or when pick mode
   * ends. An export waits for this.
   */
  answered(): Promise<void> {
    return this.pick?.asking ? new Promise((resolve) => { this.waiters.push(resolve); }) : Promise.resolve();
  }

  private set(next: RawPick | null): void {
    if (next === this.pick) return;
    this.pick = next;
    this.changed();
    // `point` calls `picked` right after this, before anyone who waited runs.
    if (!next?.asking) for (const resolve of this.waiters.splice(0)) resolve();
  }
}
