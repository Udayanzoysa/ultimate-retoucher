import { useEffect, useRef, useState } from "react";
import type { EngineId } from "../shared/catalogue.ts";
import type { BatchSummary, ExportsView, QueueChanges, QueueItem } from "../shared/contract.ts";
import { settle, type Act } from "./app.tsx";
import { batchLine, count, inState, pausedLine, queueCounts, resumeLabel, retryLabel, shownTotal, stateWord, toRetry, unfinished } from "./queue-batches.ts";
import { BatchRows } from "./queue-rows.ts";

const { retouch } = window;

const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;
const retryable = (item: QueueItem) => item.status === "failed" || item.status === "stopped";

/**
 * The rows of a batch to show, and how to show more. A small batch is in the state. A larger one is loaded in pages
 * and kept up to date by the state's changes (`BatchRows`).
 */
function useRows(batch: BatchSummary, recent: QueueItem[], changes: QueueChanges, failedOnly: boolean): { rows: QueueItem[]; more: () => void } {
  const known = inState(batch, recent, failedOnly);
  const [loaded, setLoaded] = useState<QueueItem[]>([]);
  const list = useRef<BatchRows | null>(null);
  const { batchId } = batch;
  const load = known === null;
  // The newest values, for a list that starts: only the batch makes it start again.
  const start = useRef({ changes, failedOnly });
  start.current = { changes, failedOnly };
  useEffect(() => {
    if (!load) return;
    const mine = new BatchRows({
      ...start.current, batchId, onRows: setLoaded,
      fetch: (offset, status) => settle(retouch.exportRows(batchId, offset, status)),
    });
    list.current = mine;
    return () => {
      mine.stop();
      list.current = null;
    };
  }, [load, batchId]);
  useEffect(() => list.current?.update(changes), [changes]);
  useEffect(() => list.current?.show(failedOnly), [failedOnly]);
  return { rows: known ?? loaded, more: () => list.current?.more() };
}

function Row({ item, engine, act }: { item: QueueItem; engine: EngineId; act: Act }) {
  return (
    <li className="queue-item" data-status={item.status} data-kind={item.kind}>
      <span className="queue-photo">
        {item.kind === "save-back" ? `Save back · ${item.photoName}` : item.photoName}
        {item.status === "done" && item.targetPath && item.kind === "export" && (
          <span className="muted">{` → ${fileName(item.targetPath)}`}</span>
        )}
      </span>
      <span className="queue-state">{stateWord(item.status, engine)}</span>
      <span className="queue-message" title={item.message ?? undefined}>{item.message ?? ""}</span>
      <span className="queue-actions">
        {retryable(item) && (
          <button type="button" className="button button-small" aria-label={retryLabel("Retry", engine)} title={retryLabel("Retry", engine)}
            onClick={() => void act(retouch.retryExport(item.id))}>Retry</button>
        )}
        {(item.status === "waiting" || item.status === "working") && (
          <button type="button" className="button button-small" onClick={() => void act(retouch.cancelExport(item.id))}>Cancel</button>
        )}
        {item.status === "done" && (
          <button type="button" className="button button-small button-quiet" onClick={() => void act(retouch.showExport(item.id))}>
            Show in folder
          </button>
        )}
      </span>
    </li>
  );
}

/** One batch: its counts and buttons, which are about all its rows, and the rows loaded so far. */
function Batch({ batch, recent, changes, act }: { batch: BatchSummary; recent: QueueItem[]; changes: QueueChanges; act: Act }) {
  const [wantFailed, setWantFailed] = useState(false);
  // With no failed row left the list is whole again.
  const failedOnly = wantFailed && batch.counts.failed > 0;
  const { rows, more } = useRows(batch, recent, changes, failedOnly);
  const total = shownTotal(batch, failedOnly);
  return (
    <li className="queue-batch">
      <header className="queue-batch-header">
        <h3 className="queue-batch-line">{batchLine(batch)}</h3>
        <span className="queue-actions">
          {batch.counts.failed > 0 && (failedOnly || batch.counts.failed < batch.total) && (
            <button type="button" className="button button-small button-quiet" aria-pressed={failedOnly}
              onClick={() => setWantFailed(!failedOnly)}>
              Only failed
            </button>
          )}
          {batch.canOpenFolder && (
            <button type="button" className="button button-small button-quiet" onClick={() => void act(retouch.openExportFolder(batch.batchId))}>Open folder</button>
          )}
          {toRetry(batch) > 1 && (
            <button type="button" className="button button-small" onClick={() => void act(retouch.retryBatch(batch.batchId))}>{retryLabel("Retry failed", batch.engine)}</button>
          )}
          {unfinished([batch]) > 1 && (
            <button type="button" className="button button-small" onClick={() => void act(retouch.cancelBatch(batch.batchId))}>Cancel all</button>
          )}
        </span>
      </header>
      <ul className="queue-items">{rows.map((item) => <Row key={item.id} item={item} engine={batch.engine} act={act} />)}</ul>
      {rows.length > 0 && rows.length < total && (
        <div className="queue-more">
          <span className="muted">{`${count(rows.length)} of ${count(total)} shown`}</span>
          <button type="button" className="button button-small button-quiet" onClick={more}>Show more</button>
        </div>
      )}
    </li>
  );
}

/**
 * The session's exports and Save backs in batches, newest first; the whole list can be hidden. Without any, only what
 * waits elsewhere is shown while the queue is paused: Resume starts it all, whichever screen or session is open.
 */
export function ExportQueue({ queue, act }: { queue: ExportsView; act: Act }) {
  const [expanded, setExpanded] = useState(true);
  const { batches, paused, left, leftEngines, toCloud, recent, changes } = queue;
  const none = batches.length === 0;
  if (none && !(paused && left > 0)) return null;
  const counts = queueCounts(batches);
  return (
    <section className="queue" aria-label="Export queue">
      <header className="queue-header">
        <h2>{counts ? `Export queue · ${counts}` : "Export queue"}</h2>
        {paused && left > 0 && <p className="queue-paused" role="status">{pausedLine(left, unfinished(batches))}</p>}
        {paused
          ? <button type="button" className="button button-small" onClick={() => void act(retouch.resumeExports())}>{resumeLabel(leftEngines, toCloud)}</button>
          : left > 0 && <button type="button" className="button button-small" onClick={() => void act(retouch.pauseExports())}>Pause</button>}
        {!none && (
          <button type="button" className="button button-small button-quiet" aria-expanded={expanded} aria-controls="queue-list"
            onClick={() => setExpanded(!expanded)}>
            {expanded ? "Hide queue" : "Show queue"}
          </button>
        )}
      </header>
      <ol id="queue-list" className="queue-list" hidden={!expanded || none}>
        {batches.map((batch) => <Batch key={batch.batchId} batch={batch} recent={recent} changes={changes} act={act} />)}
      </ol>
    </section>
  );
}
