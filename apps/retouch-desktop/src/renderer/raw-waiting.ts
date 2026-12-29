import type { Result } from "../shared/contract.ts";
import { sameRecipe, type RawRecipe } from "../shared/raw.ts";
import { DEBOUNCE_MS, later, type RawEdit } from "./raw-state.ts";

const FAILED: Result<void> = { ok: false, code: "unexpected", message: "Something went wrong. Please try again." };

/**
 * The RAW edit of the open photo: shown at once, sent to the main process after a while of quiet, and never lost. It is
 * shown until a state that has it arrives, so a value that comes back from the main process appears and no key press is
 * lost between the answer and the state (16 to 250 ms later).
 */
export class RawEdits {
  /** `sent`: it, or an edit it took the place of, went to the main process. */
  private shown: (RawEdit & { done: boolean; sent: boolean }) | null = null;
  private waiting: RawEdit | null = null;
  private readonly onWay = new Set<Promise<Result<void>>>();
  private readonly timer: ReturnType<typeof later>;
  private readonly send: (edit: RawEdit) => Promise<Result<void>>;
  private readonly changed: () => void;

  /** `send` gives a recipe to the main process; `changed` is called whenever `edit` is another one. */
  constructor(o: { send: (edit: RawEdit) => Promise<Result<void>>; changed: () => void; ms?: number }) {
    this.send = o.send;
    this.changed = o.changed;
    this.timer = later(() => this.settle(), o.ms ?? DEBOUNCE_MS);
  }

  /** The edit the controls show in place of the stored recipe; null: none. */
  get edit(): RawEdit | null {
    return this.shown;
  }

  /**
   * A slider's move or a key: shown at once, sent after a while of quiet. `back`: it shows what is stored. Then it is no
   * edit, unless something was sent on the way: the main process may have that already.
   */
  move(edit: RawEdit, back = false): void {
    if (this.waiting && this.waiting.photoId !== edit.photoId) this.settle();
    const sent = this.shown?.photoId === edit.photoId && this.shown.sent;
    if (back && !sent) {
      this.timer.cancel();
      this.waiting = null;
      this.show(null);
      return;
    }
    this.waiting = edit;
    this.show({ ...edit, done: false, sent });
    this.timer.call();
  }

  /** A change to keep: shown and sent at once, in place of a waiting one. */
  now(edit: RawEdit): void {
    this.move(edit);
    this.settle();
  }

  /** A slider let go, a control left, Enter in a box: a waiting edit is sent at once. A key released waits for the quiet. */
  settle(): void {
    this.timer.cancel();
    const edit = this.waiting;
    this.waiting = null;
    if (!edit) return;
    const { shown } = this;
    if (shown && edit.recipe.v === 2) shown.sent = true; // a version 1 recipe is only tried again: that changes nothing
    const answer = this.send(edit).catch(() => FAILED);
    this.onWay.add(answer);
    void answer.then((result) => {
      this.onWay.delete(answer);
      if (this.shown !== shown || !shown) return; // changed again meanwhile, or the photo was left
      if (result.ok) shown.done = true;
      else this.show(null); // refused: the stored recipe comes back
    });
  }

  /** Sends a waiting edit at once and waits for every edit on its way: ok, or the first refusal. */
  async flush(): Promise<Result<void>> {
    this.settle();
    const answers = await Promise.all(this.onWay);
    return answers.find((answer) => !answer.ok) ?? { ok: true, value: undefined };
  }

  /** The photo is left, or the session closed: its waiting edit is sent, not dropped, and shown no more. */
  leave(): void {
    this.settle();
    this.show(null);
  }

  /**
   * A new state came with this stored recipe. An edit the main process has taken is over with the state that has it. A
   * state without it was sent before that and only seen late: the edit stays until the next one.
   */
  stateArrived(stored: RawRecipe): void {
    if (this.shown?.done && sameRecipe(this.shown.recipe, stored)) this.show(null);
  }

  private show(edit: (RawEdit & { done: boolean; sent: boolean }) | null): void {
    if (edit === this.shown) return;
    this.shown = edit;
    this.changed();
  }
}
