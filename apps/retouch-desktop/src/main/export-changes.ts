/** The most rows the log keeps. Between two pushes of the state far fewer change while exports run. */
const MOST = 100;

/**
 * Which export rows changed last. The state carries them, so the window brings the rows it has up to date without
 * reading its pages again. Each change has a number, one higher than the last: a window that has seen every change up to
 * `from` misses nothing.
 */
export class ChangeLog {
  /** The newest changes, oldest first: each row once, with the number of its last change. */
  private readonly last = new Map<string, number>();
  /** The number of the newest change. */
  upTo = 0;
  /** The number of the newest change that is no longer kept. */
  from = 0;

  note(exportId: string): void {
    this.last.delete(exportId);
    this.last.set(exportId, (this.upTo += 1));
    if (this.last.size <= MOST) return;
    const [oldest, number] = this.last.entries().next().value!;
    this.last.delete(oldest);
    this.from = number;
  }

  get ids(): string[] {
    return [...this.last.keys()];
  }
}
