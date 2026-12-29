import { EXPORT_PAGE, type ExportStatus, type QueueChanges, type QueueItem, type Result } from "../shared/contract.ts";

/**
 * The list with these rows brought up to date: a row in it is replaced, in its place. In a list of failed rows one that
 * is not failed any more goes (`left` is then true), and a new failed one comes in at its place in the queue: at the end
 * only when the list is `whole`, else it belongs to a page that is not loaded.
 */
function merged(list: QueueItem[], changed: Iterable<QueueItem>, failedOnly: boolean, whole: boolean): { rows: QueueItem[]; left: boolean } {
  const rows = new Map(list.map((row) => [row.id, row]));
  const last = list.at(-1)?.place ?? 0;
  let left = false;
  let added = false;
  for (const item of changed) {
    if (rows.has(item.id)) {
      if (!failedOnly || item.status === "failed") rows.set(item.id, item);
      else left = rows.delete(item.id);
    } else if (failedOnly && item.status === "failed" && (whole || item.place < last)) {
      rows.set(item.id, item);
      added = true;
    }
  }
  const all = [...rows.values()];
  return { rows: added ? all.sort((a, b) => a.place - b.place) : all, left };
}

export type BatchRowsOptions = {
  batchId: string;
  /** Only the failed rows, or all of them. */
  failedOnly: boolean;
  /** The changes in the state when the list starts. */
  changes: QueueChanges;
  /** Asks for the page of rows from `offset`. */
  fetch: (offset: number, status?: ExportStatus) => Promise<Result<QueueItem[]>>;
  onRows: (rows: QueueItem[]) => void;
};

/**
 * The first rows of a batch that is too large for the state, in queue order. A page is loaded once, when it is asked
 * for; after that each state brings the rows that changed. The loaded pages are read again only when the list cannot
 * know what changed: more rows changed than the state carries, or a row left a list of failed ones, which moves the
 * later pages. There is never more than one page being read, whatever happens meanwhile.
 */
export class BatchRows {
  private readonly o: BatchRowsOptions;
  private failedOnly: boolean;
  private rows: QueueItem[] = [];
  /** Whether no row comes after these. */
  private whole = false;
  /** How many rows to show. */
  private wanted = EXPORT_PAGE;
  /** The number of the last change seen. */
  private seen: number;
  /** The loaded rows are to be read again from the first. */
  private stale = true;
  private loading = false;
  private stopped = false;
  /** Goes up when another list is asked for: pages of the last one are of no use. */
  private list = 0;
  /** What changed while pages are read: a page that comes may be older. */
  private readonly meanwhile = new Map<string, QueueItem>();

  constructor(options: BatchRowsOptions) {
    this.o = options;
    this.failedOnly = options.failedOnly;
    this.seen = options.changes.upTo;
    void this.load();
  }

  /** Shows the failed rows or all of them, from the first page. */
  show(failedOnly: boolean): void {
    if (failedOnly === this.failedOnly) return;
    this.failedOnly = failedOnly;
    this.list += 1;
    this.whole = false;
    this.wanted = EXPORT_PAGE;
    this.stale = true;
    this.set([]);
    void this.load();
  }

  /** Shows one page more. */
  more(): void {
    this.wanted = this.rows.length + EXPORT_PAGE;
    this.whole = false;
    void this.load();
  }

  /** A new state has come. */
  update({ from, upTo, rows }: QueueChanges): void {
    if (upTo > this.seen) {
      if (this.seen < from) this.stale = true;
      this.seen = upTo;
      const mine = rows.filter((row) => row.batchId === this.o.batchId);
      if (this.loading) for (const row of mine) this.meanwhile.set(row.id, row);
      if (mine.length > 0) this.bring(this.rows, mine);
    }
    void this.load(); // Nothing to do, unless a page could not be read before.
  }

  /** The list is not shown any more. */
  stop(): void {
    this.stopped = true;
  }

  private bring(list: QueueItem[], changed: Iterable<QueueItem>): void {
    const { rows, left } = merged(list, changed, this.failedOnly, this.whole);
    if (left) this.stale = true;
    this.set(rows);
  }

  private set(rows: QueueItem[]): void {
    this.rows = rows;
    if (!this.stopped) this.o.onRows(rows);
  }

  private get lacking(): boolean {
    return this.stale || (this.rows.length < this.wanted && !this.whole);
  }

  private async load(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    try {
      while (!this.stopped && this.lacking) if (!(await this.read())) return;
    } finally {
      this.loading = false;
    }
  }

  /** Reads the pages that are missing, or all again, one after another. False when one could not be read. */
  private async read(): Promise<boolean> {
    const { list, failedOnly } = this;
    const again = this.stale;
    this.stale = false;
    this.meanwhile.clear();
    const read = new Map((again ? [] : this.rows).map((row) => [row.id, row]));
    for (;;) {
      const page = await this.o.fetch(read.size, failedOnly ? "failed" : undefined);
      if (this.stopped || list !== this.list) return true; // `show` asked for another list, which is read next.
      if (!page.ok) {
        if (again) this.stale = true;
        return false;
      }
      const had = read.size;
      for (const row of page.value) read.set(row.id, row);
      if (read.size === had && page.value.length === EXPORT_PAGE) {
        this.stale = true; // The rows have moved by a whole page: only reading from the first helps.
        return true;
      }
      this.whole = page.value.length < EXPORT_PAGE;
      if (this.whole || read.size >= this.wanted) break;
    }
    this.bring([...read.values()], this.meanwhile.values());
    return true;
  }
}
