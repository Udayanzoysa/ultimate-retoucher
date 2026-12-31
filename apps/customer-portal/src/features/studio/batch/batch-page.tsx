"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { creditSummaryKey } from "../api";
import { isAwaited } from "../controls/awaited";
import { waitingPress } from "../controls/waiting-press";
import { displayError } from "../display-error";
import { capabilitiesKey, engineInfo, getCapabilities } from "../engine/capabilities";
import { QuoteDialog } from "../selection/quote-dialog";
import { createQuote, type Quote } from "../selection/selection-api";
import { shownEngine, toolsLine } from "../selection/selection-words";
import styles from "../studio.module.css";
import { batchKeys, changeBatch, getBatch, retryFailed, type BatchAction, type BatchSummary } from "./batch-api";
import b from "./batch.module.css";
import { BatchHeader, PhotoNotes, PhotosDrop } from "./batch-parts";
import { nextStep } from "./batch-next";
import { fastestPollMs, nextPollMs, slowestPollMs } from "./batch-poll";
import { BatchRows } from "./batch-rows";
import { priceRetry, retryAnswer, runRetry } from "./batch-retry";
import { batchProgress, batchState, countWords, creditsWords, emptyBatch, heldForCheck, isWorking, limitedUploads, missingPhotos, retryableFailed, retryBlocked, retryProgressLine, someStartedAgain, uploadedCount } from "./batch-words";
import { batchStorage, forgetFinished } from "./batch-work";
import { checkPick, pickNotes } from "./file-check";
import { useBatchUploads } from "./use-batch-uploads";

const back = { href: "/workspace/batch", label: "All batches" };

/** One summary at a time: every 2 s while the batch moves, slower while it stands still, none once it is finished. */
function useBatchSummary(batchId: string) {
  const client = useQueryClient();
  const poll = useRef<{ previous: BatchSummary | null; ms: number }>({ previous: null, ms: fastestPollMs });
  const uploading = useRef(false);
  const queryKey = batchKeys.summary(batchId);
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      try {
        const batch = await getBatch(batchId, signal);
        const { previous, ms } = poll.current;
        poll.current = { previous: batch, ms: nextPollMs(previous, batch, ms, uploading.current) };
        return batch;
      } catch (error) {
        if (!signal.aborted) poll.current.ms = slowestPollMs;
        throw error;
      }
    },
    refetchInterval: ({ state }) => state.data ? poll.current.ms || (uploading.current ? fastestPollMs : false) : false,
  });
  return {
    query,
    /** Told after every draw, before the next wait is set. */
    setUploading: (now: boolean) => { uploading.current = now; },
    /** An action's answer is the newest state: a poll already on its way is dropped, and the polls start again. */
    async show(batch: BatchSummary) {
      await client.cancelQueries({ queryKey });
      poll.current = { previous: batch, ms: fastestPollMs };
      client.setQueryData(queryKey, batch);
    },
  };
}

function CancelDialog({ open, onCancel, onClose }: { open: boolean; onCancel: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);
  return (
    <dialog className={styles.confirmation} ref={dialog} aria-labelledby="cancel-batch-title" aria-describedby="cancel-batch-detail" onClose={onClose}>
      <h2 id="cancel-batch-title">Cancel this batch?</h2>
      <p id="cancel-batch-detail">Uploads stop, and photos that wait are not processed: their credits are returned. Photos already started still finish. A cancelled batch can’t be started again.</p>
      <form method="dialog">
        <button type="submit" className={styles.secondaryButton}>Keep the batch</button>
        <button type="button" className={styles.primaryButton} onClick={onCancel}>Cancel batch</button>
      </form>
    </dialog>
  );
}

export function BatchPage({ batchId }: { batchId: string }) {
  const client = useQueryClient();
  const { query, setUploading, show } = useBatchSummary(batchId);
  const batch = query.data;
  const uploads = useBatchUploads(batchId, batch?.cancelled, async () => {
    void client.invalidateQueries({ queryKey: creditSummaryKey });
    const queryKey = batchKeys.summary(batchId);
    await client.refetchQueries({ queryKey });
    return client.getQueryData<BatchSummary>(queryKey)?.counts.total ?? 0;
  });
  // A layout effect runs before the query sets its next wait, which reads this.
  useLayoutEffect(() => { setUploading(uploads.running); });
  const capabilities = useQuery({ queryKey: capabilitiesKey, queryFn: ({ signal }) => getCapabilities(signal) });
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  // Why the price is shown a second time.
  const [notice, setNotice] = useState("");
  const [notTaken, setNotTaken] = useState<{ name: string; message: string }[]>([]);
  const [picked, setPicked] = useState({ line: "", problem: "" });
  // Photos the running retry has started so far.
  const [startedAgain, setStartedAgain] = useState(0);
  const retryWaitId = useId();

  const settled = async (next: BatchSummary) => {
    await show(next);
    void client.invalidateQueries({ queryKey: creditSummaryKey });
    void client.invalidateQueries({ queryKey: batchKeys.lists });
  };
  const change = useMutation({ mutationFn: (action: BatchAction) => changeBatch(batchId, action), onSuccess: settled });
  const priceKey = ["price", useId()];
  const pricing = useMutation({ mutationKey: priceKey, mutationFn: (current: BatchSummary) => createQuote(current.selection, current.counts.failed) });
  // Pending from the confirm until the last step, so nothing else can be pressed and the dialog stays.
  const retry = useMutation({
    mutationFn: (quoteId: string) => runRetry({
      call: () => retryFailed(batchId, quoteId),
      read: () => getBatch(batchId),
      onStep: async (next, started) => {
        setStartedAgain(started);
        await show(next);
      },
    }),
    onSuccess: ({ batch: next }) => settled(next),
  });
  const reprice = useMutation({
    mutationFn: () => priceRetry(
      async () => {
        const fresh = await getBatch(batchId);
        await show(fresh);
        return fresh;
      },
      (fresh) => createQuote(fresh.selection, fresh.counts.failed),
    ),
  });
  const checking = pricing.isPending || reprice.isPending;
  const busy = change.isPending || checking || retry.isPending;

  useEffect(() => {
    if (batch) forgetFinished(batchStorage, batchId, batch);
  }, [batch, batchId]);

  // The same text while the counts stay the same, so the rows are neither read nor drawn again.
  const counts = useMemo(() => JSON.stringify(batch?.counts), [batch?.counts]);

  if (!batch) {
    return (
      <section className={styles.studio} aria-labelledby="batch-title">
        <BatchHeader title="Batch" back={back} />
        <div className={b.body}>
          {query.isError
            ? <p role="alert" className={styles.toolMessage}>{displayError(query.error, "This batch couldn’t load.")} <button type="button" onClick={() => void query.refetch()}>Retry</button></p>
            : <p role="status" className={styles.toolMessage}>Loading batch…</p>}
        </div>
      </section>
    );
  }

  const { total } = batch.counts;
  const { chosen, left, running } = uploads;
  const { ended, of } = batchProgress(batch.counts, chosen);
  const failed = retryableFailed(batch);
  const retryWait = failed > 0 ? retryBlocked(batch) : null;
  const engine = shownEngine(batch.engine, engineInfo(capabilities.data, batch.engine).simulated);
  const next = uploads.ready ? nextStep(batch, uploads) : "none";
  const waiting = left > 0 || uploads.toAdd > 0 || next !== "none";
  const open = !batch.cancelled && (running || isWorking(batch) || waiting);
  const asking = next === "missing" || next === "empty";
  // Out-of-date lines are dropped, not only hidden, so a later upload can’t bring them back.
  const notes = pickNotes(picked, { running, asking });
  if (notes !== picked) setPicked(notes);

  function act(action: BatchAction) {
    if (busy) return;
    setProblem("");
    if (action === "cancel") uploads.stop();
    change.mutate(action, {
      onError: (error) => setProblem(displayError(error, "The batch couldn’t be changed. Try again.")),
    });
  }

  function askRetry(current: BatchSummary) {
    if (busy || isAwaited(client, priceKey)) return;
    setProblem("");
    setNotice("");
    pricing.mutate(current, {
      onSuccess: setQuote,
      onError: (error) => setProblem(displayError(error, "The price couldn’t be checked. Try again.")),
    });
  }

  function confirmRetry() {
    if (!quote?.enough || busy) return;
    setProblem("");
    setStartedAgain(0);
    retry.mutate(quote.id, {
      onSuccess: (result) => {
        if (result.end === "refused" && result.code === "quote_changed") {
          askAgain(result.why);
          return;
        }
        if (result.end === "refused") setProblem(result.why);
        if (result.end === "lost") setProblem(someStartedAgain);
        if (result.end === "held") setProblem(heldForCheck);
        setQuote(null);
      },
      onError: (error) => {
        const answer = retryAnswer(error);
        if ("again" in answer) {
          askAgain(answer.again);
          return;
        }
        setProblem(answer.problem);
        if (answer.close) setQuote(null);
      },
    });
  }

  /** The dialog closes, and opens again with the new price under the server's reason. */
  function askAgain(why: string) {
    setQuote(null);
    reprice.mutate(undefined, {
      onSuccess: (next) => {
        if (!next) {
          setProblem(why);
          return;
        }
        setNotice(why);
        setQuote(next);
      },
      onError: (error) => setProblem(displayError(error, "The price couldn’t be checked. Try again.")),
    });
  }

  function pickAgain(files: File[]) {
    const { add, refused, line, problem: noRoom } = checkPick(files, { limit: capabilities.data?.limits.batchPhotos ?? Infinity, total, missing: next === "missing" });
    setNotTaken(refused.map(({ index, reason }) => ({ name: files[index].name, message: reason })));
    setPicked({ line, problem: noRoom });
    if (add.length) uploads.addFiles(add.map((index) => files[index]));
  }

  const numbers: [string, string][] = [
    ["Uploaded", `${countWords(uploadedCount({ total, here: uploads.here, of }))} of ${countWords(of)}`],
    ["Queued", countWords(batch.counts.queued)],
    ["Processing", countWords(batch.counts.processing)],
    ["Finished", countWords(batch.counts.completed)],
    ["Failed", countWords(batch.counts.failed)],
    ["Needs review", countWords(batch.counts.needs_review)],
    ...(batch.counts.cancelled ? [["Cancelled", countWords(batch.counts.cancelled)] satisfies [string, string]] : []),
  ];

  return (
    <section className={styles.studio} aria-labelledby="batch-title">
      <BatchHeader title={batch.name} back={back}>
        {open && (batch.paused
          ? <button type="button" className={styles.primaryButton} disabled={busy} onClick={() => act("resume")}>Resume</button>
          : <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => act("pause")}>Pause</button>)}
        {failed > 0 && <button type="button" className={`${styles.secondaryButton} ${styles.keepsFocus}`} disabled={(busy && !checking) || Boolean(retryWait)}
          {...(retryWait ? { "aria-describedby": retryWaitId } : {})} {...waitingPress(checking, () => askRetry(batch))}>
          {checking ? "Checking the price…" : "Retry failed"}
        </button>}
        {open && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setConfirming(true)}>Cancel batch</button>}
      </BatchHeader>
      <div className={b.body}>
        <div className={b.about}>
          <p><strong>Processed with {engine}</strong></p>
          <p>Tools: {toolsLine(batch.selection.tools.map((tool) => tool.id), capabilities.data)}</p>
        </div>
        <div className={b.progress}>
          <p role="status">{batchState(batch, running, waiting)}</p>
          <progress className={b.bar} value={ended} max={of || 1} aria-label="Photos done" />
          <span>{countWords(ended)} of {countWords(of)} done</span>
        </div>
        <dl className={b.numbers}>
          {numbers.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <p className={b.credits}>Credits: {creditsWords(batch)}</p>
        {retryWait && <p id={retryWaitId} className={styles.toolMessage}>{retryWait}</p>}
        {query.isError && <p role="alert" className={styles.toolMessage}>Batch status couldn’t refresh. <button type="button" onClick={() => void query.refetch()}>Retry</button></p>}
        {problem && !quote && <p role="alert" className={styles.warning}>{problem}</p>}
        {batch.counts.needs_review > 0 && <p className={styles.warning}>{engine} processing did not confirm some photos. Their credits are held until support settles them; you are not charged twice.</p>}
        {uploads.limited && <p role="status" className={styles.toolMessage}>{limitedUploads}</p>}
        {running && <p className={styles.toolMessage}>Keep this page open until every photo is uploaded.</p>}
        {!batch.cancelled && uploads.problem && <p role="alert" className={styles.warning}>{uploads.problem}</p>}
        {next === "continue" && <button type="button" className={`${styles.secondaryButton} ${b.again}`} disabled={busy} onClick={uploads.again}>Upload the rest</button>}
        {asking && <div className={b.missing}>
          <p>{next === "empty" ? emptyBatch : missingPhotos}</p>
          <PhotosDrop compact label="Pick photos" disabled={busy} onPick={pickAgain} />
        </div>}
        {picked.line && <p role="status" className={styles.toolMessage}>{picked.line}</p>}
        {picked.problem && <p role="alert" className={styles.warning}>{picked.problem}</p>}
        <PhotoNotes title="Not uploaded" photos={uploads.failed} />
        <PhotoNotes title="Not added to the batch" photos={uploads.refused} />
        <PhotoNotes title="Not part of this batch" photos={notTaken} />
        <BatchRows batchId={batchId} counts={counts} />
      </div>
      <CancelDialog open={confirming} onClose={() => setConfirming(false)} onCancel={() => {
        setConfirming(false);
        act("cancel");
      }} />
      <QuoteDialog mode="batch" retry quote={quote} capabilities={capabilities.data} starting={retry.isPending}
        {...(retry.isPending && quote ? { progress: retryProgressLine(startedAgain, quote.photoCount) } : {})}
        {...(notice ? { notice } : {})} {...(problem ? { problem } : {})} onStart={confirmRetry} onBack={() => setQuote(null)} />
    </section>
  );
}
