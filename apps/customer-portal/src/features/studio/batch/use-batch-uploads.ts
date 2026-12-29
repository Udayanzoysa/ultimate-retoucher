"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { uploadStudioImage } from "../api";
import { addPhotos } from "./batch-api";
import { atRest, newWork, runBatch, type BatchWork, type RunState } from "./batch-run";
import { batchStorage, chosenCount, closeWork, startWork, workFor, workOf } from "./batch-work";
import { warnBeforeLeaving } from "./leave-warning";

const standing = (work: BatchWork<File> | undefined): RunState => atRest(work ?? newWork<File>([]));

/**
 * The uploads of one batch, for as long as its page is open: they start with the files that wait for it, stop when the
 * page is left, and go on when it is opened again in the same tab. `cancelled` is not known until the batch is read:
 * nothing starts before, and a cancelled batch lets its files go. `onEnd` reads the batch again and gives its photo count.
 */
export function useBatchUploads(batchId: string, cancelled: boolean | undefined, onEnd: () => Promise<number>) {
  const [state, setState] = useState<RunState>(() => standing(undefined));
  const [running, setRunning] = useState(false);
  // Until the effect below has looked for waiting files, the page must not ask for them.
  const [ready, setReady] = useState(false);
  // How many photos were chosen, while some of them may not be in the batch; 0 once all are.
  const [chosen, setChosen] = useState(0);
  const run = useRef<AbortController | null>(null);
  const ended = useRef(onEnd);
  useEffect(() => { ended.current = onEnd; });

  const stop = useCallback(() => {
    run.current?.abort();
    run.current = null;
    setRunning(false);
    // A run that is stopped says nothing more; the files it leaves are counted here.
    setState(({ failed }) => ({ ...standing(workOf(batchId)), failed }));
  }, [batchId]);

  const begin = useCallback(async (work: BatchWork<File> | undefined) => {
    if (run.current || !work || (!work.files.size && !work.uploaded.size)) return;
    const controller = new AbortController();
    run.current = controller;
    setRunning(true);
    await runBatch(work, {
      upload: async (file, signal) => (await uploadStudioImage(file, "original", signal)).id,
      add: (imageIds, signal) => addPhotos(batchId, imageIds, signal),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      onChange: setState,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    // The batch is read once more with its last photos before the page says the uploads are over.
    const total = await ended.current();
    // Also when the page was left meanwhile: the run itself had ended.
    closeWork(batchStorage, batchId, total);
    if (controller.signal.aborted) return;
    run.current = null;
    setChosen(chosenCount(batchStorage, batchId));
    setRunning(false);
  }, [batchId]);

  useEffect(() => {
    if (cancelled === undefined) return;
    const work = workFor(batchStorage, batchId, cancelled);
    setChosen(chosenCount(batchStorage, batchId));
    setState(standing(work));
    setRunning(false);
    setReady(true);
    void begin(work);
    return () => {
      run.current?.abort();
      run.current = null;
    };
  }, [batchId, cancelled, begin]);

  useEffect(() => (running ? warnBeforeLeaving(window) : undefined), [running]);

  return {
    ...state,
    ready,
    running,
    chosen,
    stop,
    /** Goes on with what is left: the failed files and the photos refused for credits included. */
    again: () => void begin(workOf(batchId)),
    addFiles(files: File[]) {
      const work = startWork(batchStorage, batchId, files);
      setChosen(chosenCount(batchStorage, batchId));
      void begin(work);
    },
  };
}
