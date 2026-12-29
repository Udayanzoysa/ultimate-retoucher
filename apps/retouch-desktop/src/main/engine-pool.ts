import type { Engine, EngineLike } from "./engine.ts";
import { RetouchError } from "./errors.ts";

/** What the pool needs of an engine. `Engine` is one. */
export interface PoolEngine extends EngineLike {
  /** True once it has stopped too often to be started again. */
  readonly keepsStopping?: boolean;
  /** Ends the process for good. */
  stop(): Promise<void>;
  /** Cancels every request that waits or runs. */
  cancelAll(): void;
}

export const MOST_WORKERS = 4;

/** `n` as a number of export engines: whole, 1 to 4. */
export const workersFrom = (n: number): number => (Number.isFinite(n) ? Math.min(MOST_WORKERS, Math.max(1, Math.trunc(n))) : 1);

/**
 * The number of export engines for a computer nobody chose one for. An engine uses up to 1.5 GB: 2 GB is counted for
 * each, after 4 GB for the system and the app, and 4 logical cores.
 */
export function defaultWorkers(computer: { cores: number; memory: number }): number {
  const gigabytes = Math.round(computer.memory / 1024 ** 3);
  return workersFrom(Math.min(computer.cores / 4, (gigabytes - 4) / 2));
}

type Slot<E> = { engine: E; photoId: string | null };
type Waiting<E> = { photoId: string; start: (slot: Slot<E>) => void; reject: (error: Error) => void };

const stoppedError = () => new RetouchError("engine_stopped", "The image engine stopped. Try again.");

/**
 * The engine processes exports run on: at most `size`, made when they are first needed. Each does one piece of work at a
 * time, and a photo is only ever on one of them: more work for the same photo waits its turn.
 */
export class EnginePool<E extends PoolEngine = Engine> {
  private readonly make: () => E;
  private size: number;
  private readonly slots: Slot<E>[] = [];
  private waiting: Waiting<E>[] = [];
  /** Engines being closed: `close` waits for them too. */
  private readonly stopping = new Set<Promise<unknown>>();
  private closed = false;

  constructor(make: () => E, size: number) {
    this.make = make;
    this.size = Math.max(1, Math.trunc(size));
  }

  /** Runs `work` with an engine of its own, as soon as one is free and nothing else runs for this photo. */
  run<T>(photoId: string, work: (engine: E) => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.closed) return reject(stoppedError());
      const start = (slot: Slot<E>) => {
        const done = new Promise<T>((answer) => answer(work(slot.engine)));
        // The engine is free before the caller hears of it.
        void done.catch(() => undefined).then(() => this.release(slot)).then(() => done).then(resolve, reject);
      };
      this.waiting.push({ photoId, start, reject });
      this.pump();
    });
  }

  /** Changes how many engines there may be. Idle ones above it are closed now, busy ones when their work is done. */
  resize(size: number): void {
    this.size = Math.max(1, Math.trunc(size));
    this.trim();
    this.pump();
  }

  /** True once every engine there may be has stopped too often to be started again: then all work fails. */
  get keepsStopping(): boolean {
    return this.slots.length >= this.size && this.slots.every((slot) => slot.engine.keepsStopping);
  }

  /** Closes the engines that stopped too often, so new ones are made in their place. */
  renew(): void {
    for (const slot of this.slots.filter((each) => each.photoId === null && each.engine.keepsStopping)) {
      this.slots.splice(this.slots.indexOf(slot), 1);
      this.stop(slot);
    }
    this.pump();
  }

  /** Drops the photo's waiting work and cancels what its engine does now, which ends that process and no other. */
  cancel(photoId: string): void {
    const dropped = this.waiting.filter((item) => item.photoId === photoId);
    this.waiting = this.waiting.filter((item) => item.photoId !== photoId);
    for (const item of dropped) item.reject(new RetouchError("cancelled", "Cancelled."));
    this.slots.find((slot) => slot.photoId === photoId)?.engine.cancelAll();
  }

  /** Ends every engine and refuses all other work. Resolves when the processes are gone. */
  async close(): Promise<void> {
    this.closed = true;
    for (const item of this.waiting.splice(0)) item.reject(stoppedError());
    for (const slot of this.slots.splice(0)) this.stop(slot);
    await Promise.all(this.stopping);
  }

  private stop(slot: Slot<E>): void {
    const over = slot.engine.stop().catch((error: unknown) => console.error("An export engine did not stop cleanly:", error));
    this.stopping.add(over);
    void over.then(() => this.stopping.delete(over));
  }

  private release(slot: Slot<E>): void {
    slot.photoId = null;
    this.trim();
    this.pump();
  }

  /** Closes idle engines while there are too many, one that keeps stopping first. */
  private trim(): void {
    while (this.slots.length > this.size) {
      const idle = this.slots.filter((slot) => slot.photoId === null);
      const slot = idle.find((s) => s.engine.keepsStopping) ?? idle[0];
      if (!slot) return;
      this.slots.splice(this.slots.indexOf(slot), 1);
      this.stop(slot);
    }
  }

  private pump(): void {
    for (;;) {
      const at = this.waiting.findIndex((item) => !this.slots.some((slot) => slot.photoId === item.photoId));
      if (at < 0) return;
      let slot: Slot<E> | null;
      try {
        slot = this.free();
      } catch (error) {
        this.waiting.splice(at, 1)[0]!.reject(error as Error);
        continue;
      }
      if (!slot) return;
      const item = this.waiting.splice(at, 1)[0]!;
      slot.photoId = item.photoId;
      item.start(slot);
    }
  }

  /**
   * An engine for the next work, or null when it has to wait. One that keeps stopping fails everything it is given, so
   * it gets work only when no other engine is left or can be made: then its own message says what is wrong.
   */
  private free(): Slot<E> | null {
    if (this.slots.filter((slot) => slot.photoId !== null).length >= this.size) return null;
    const works = this.slots.filter((slot) => !slot.engine.keepsStopping);
    const idle = works.find((slot) => slot.photoId === null);
    if (idle) return idle;
    if (this.slots.length < this.size) {
      const slot: Slot<E> = { engine: this.make(), photoId: null };
      this.slots.push(slot);
      return slot;
    }
    return works.length > 0 ? null : this.slots.find((slot) => slot.photoId === null) ?? null;
  }
}
