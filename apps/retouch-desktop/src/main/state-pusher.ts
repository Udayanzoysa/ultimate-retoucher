/** Changes are sent at most once a frame, so a big import does not flood the window. */
const FRAME_MS = 16;
/** While exports run: at most 4 times a second. The state of a session with 1,000 photos takes time to build. */
const BUSY_MS = 250;

export type StatePusherOptions = {
  send: () => void;
  /** Whether an export runs now. */
  busy: () => boolean;
  now?: () => number;
  /** Runs it after `ms`; the function it returns takes that back. */
  later?: (run: () => void, ms: number) => () => void;
};

/** Sends the state to the window after changes: many changes close together are one push, and the last is never lost. */
export class StatePusher {
  private readonly o: Required<StatePusherOptions>;
  private planned: { at: number; drop: () => void } | null = null;
  private last = -Infinity;

  constructor(options: StatePusherOptions) {
    this.o = {
      now: () => performance.now(),
      later: (run, ms) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      ...options,
    };
  }

  changed(): void {
    const now = this.o.now();
    const at = Math.max(now + FRAME_MS, this.o.busy() ? this.last + BUSY_MS : 0);
    if (this.planned && this.planned.at <= at) return;
    this.planned?.drop();
    this.planned = {
      at,
      drop: this.o.later(() => {
        this.planned = null;
        this.last = this.o.now();
        this.o.send();
      }, at - now),
    };
  }

  /** Drops the planned push. */
  stop(): void {
    this.planned?.drop();
    this.planned = null;
  }
}
