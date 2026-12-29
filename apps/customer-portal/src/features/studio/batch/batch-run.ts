import { ApiError } from "@founders/api-client";
import { displayError } from "../display-error.ts";
import type { AddedPhoto } from "./batch-api.ts";
import { fileKey } from "./file-check.ts";
import { limitPause } from "./limit-pause.ts";
import { backOff, isPhotoRefused, runUploads, type Wait } from "./upload-queue.ts";

const atOnce = 3;
const tries = 3;
const addEvery = 20;

/** What a file is known by when it is picked again. */
type Photo = Parameters<typeof fileKey>[0];

/** `notUploaded`: refused at the upload itself, so it has no image id and never counts as uploaded. */
export type RefusedPhoto<T> = { file: T; code: string; message: string; notUploaded?: boolean };

/** Tells apart the entries of photos that have no image id. */
let notUploaded = 0;

/**
 * What is still to do for a batch in this tab: files to upload, and uploaded photos (by image id) to add to it. The
 * photos the server refused are kept with them, so they stay listed from one run to the next. One refused for a reason
 * that holds for every photo, such as too few credits, is also still in `uploaded`: the next run asks for it again.
 * `taken`: the files this tab got into the batch, each with its job; identical pictures have the same one.
 */
export type BatchWork<T> = {
  files: Set<T>; uploaded: Map<string, T>; refused: Map<string, RefusedPhoto<T>>; taken: Map<string, string>;
};

export type ListedPhoto = { name: string; message: string };

export type RunState = {
  /** Files not uploaded yet, the failed ones included. */
  left: number;
  /** Uploaded, and still to be added to the batch. */
  toAdd: number;
  /** Uploaded from this tab, whether in the batch, still to be added or refused. */
  here: number;
  failed: ListedPhoto[];
  /** Uploaded, but not taken into the batch. */
  refused: ListedPhoto[];
  /** Why the run stopped before its end. */
  problem: string;
  /** The batch takes no more photos, so another run can’t help. */
  closed: boolean;
  /** The server asked to wait; the run goes on by itself. */
  limited: boolean;
};

export function newWork<T>(files: Iterable<T>): BatchWork<T> {
  return { files: new Set(files), uploaded: new Map(), refused: new Map(), taken: new Map() };
}

/** How the work stands while no run is on. */
export function atRest(work: BatchWork<{ name: string }>): RunState {
  return {
    left: work.files.size,
    toAdd: work.uploaded.size,
    here: work.taken.size + new Set([
      ...work.uploaded.keys(), ...[...work.refused].filter(([, photo]) => !photo.notUploaded).map(([imageId]) => imageId),
    ]).size,
    failed: [],
    refused: [...work.refused.values()].map(({ file, message }) => ({ name: file.name, message })),
    problem: "",
    closed: false,
    limited: false,
  };
}

const noCredits = "insufficient_credits";
const noCreditsProblem = "There are not enough credits for the rest of the photos. Buy credits, then press “Upload the rest”. Photos already uploaded are not uploaded again.";
/** Refusals of one photo that every other photo would get too. */
const forAllPhotos = new Set([noCredits, "pro_required", "cloud_off", "vendor_unconfigured"]);
const signedOutProblem = "You are signed out, so the uploads stopped. Sign in again, then press “Upload the rest”. Your photos are kept while this tab stays open.";

/** The server answers 403 with this code when nobody is signed in. */
function isSignedOut(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.code === "not_authenticated");
}

function isPriceGone(error: unknown): boolean {
  return error instanceof ApiError && error.code === "quote_changed";
}

/** A refusal is final; no answer and a busy server are worth another try. */
function isRefusal(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400 && error.status < 500;
}

/**
 * Adds the uploaded photos of `work` to the batch and uploads its files, taking each out of `work` once it is in: after
 * an abort or a problem, what is left there is what the next run does. The first photo is added at once, because the
 * batch keeps the quoted price from then on; the others follow twenty at a time, one request after another. The run stops
 * when no other photo could be added either: too few credits, an engine this account can’t use now, a price no longer
 * held, or nobody signed in.
 */
export async function runBatch<T extends Photo>(work: BatchWork<T>, { upload, add, wait, onChange, signal }: {
  upload: (file: T, signal: AbortSignal) => Promise<string>;
  add: (imageIds: string[], signal: AbortSignal) => Promise<AddedPhoto[]>;
  wait: Wait;
  /** Not called after `signal` aborts. */
  onChange: (state: RunState) => void;
  signal: AbortSignal;
}): Promise<void> {
  // Ends with the page, or when the batch takes no more photos.
  const stop = new AbortController();
  const leave = () => stop.abort(signal.reason);
  if (signal.aborted) leave();
  signal.addEventListener("abort", leave, { once: true });

  let failed: ListedPhoto[] = [];
  let problem = "";
  let closed = false;
  const tell = () => {
    if (!signal.aborted) onChange({ ...atRest(work), failed, problem, closed, limited: pause.isOn() });
  };
  const pause = limitPause({ wait, signal: stop.signal, onChange: tell });

  function halt(why: string) {
    if (stop.signal.aborted) return;
    problem = why;
    stop.abort();
  }

  /** Every request of the run: it waits when the server asks to, and a lost sign-in ends the run. */
  async function send<R>(request: () => Promise<R>): Promise<R> {
    try {
      return await pause.send(request);
    } catch (error) {
      if (isSignedOut(error)) halt(signedOutProblem);
      throw error;
    }
  }

  async function addNow(imageIds: string[]) {
    for (let attempt = 1; !stop.signal.aborted; attempt += 1) {
      try {
        const rows = await send(() => add(imageIds, stop.signal));
        if (stop.signal.aborted) return;
        const answers = new Map(rows.map((row) => [row.imageId, row]));
        let stopping: AddedPhoto | undefined;
        for (const imageId of imageIds) {
          const file = work.uploaded.get(imageId);
          const row = answers.get(imageId);
          if (!file) continue;
          if (row?.status !== "refused") {
            work.refused.delete(imageId);
            work.uploaded.delete(imageId);
            work.taken.set(fileKey(file), row?.jobId ?? imageId);
            continue;
          }
          const message = row.message || "This photo couldn’t be added.";
          work.refused.set(imageId, { file, code: row.code ?? "", message });
          if (forAllPhotos.has(row.code ?? "")) stopping ??= { ...row, message };
          else work.uploaded.delete(imageId);
        }
        // The photos after these would be refused too.
        if (stopping) halt(stopping.code === noCredits ? noCreditsProblem : stopping.message ?? "");
        tell();
        return;
      } catch (error) {
        if (stop.signal.aborted) return;
        if (attempt >= tries || isRefusal(error)) {
          closed = isPriceGone(error);
          halt(closed
            ? "The price of this batch is no longer held. Start a new batch with these photos."
            : displayError(error, "The photos couldn’t be added to the batch."));
          return;
        }
        await wait(backOff[attempt - 1]);
      }
    }
  }

  const toAdd = [...work.uploaded.keys()];
  let adding = Promise.resolve();
  let first = !toAdd.length;
  const addReady = (least: number) => {
    while (toAdd.length && toAdd.length >= least) {
      const imageIds = toAdd.splice(0, addEvery);
      adding = adding.then(() => addNow(imageIds));
    }
  };

  tell();
  // Photos of an earlier run come first: when they are refused again, no file is uploaded for nothing.
  addReady(1);
  await adding;
  await runUploads([...work.files], async (file) => {
    let imageId: string;
    try {
      imageId = await send(() => upload(file, stop.signal));
    } catch (error) {
      // Refused for the photo itself: it is listed with the refused ones and not offered again.
      if (!stop.signal.aborted && isPhotoRefused(error)) {
        work.files.delete(file);
        work.refused.set(`not-uploaded-${notUploaded += 1}`, {
          file, code: (error as ApiError).code, message: displayError(error, "The photo couldn’t be uploaded."), notUploaded: true,
        });
      }
      throw error;
    }
    // Cut off just as the answer came: the file is still to do.
    stop.signal.throwIfAborted();
    work.files.delete(file);
    work.uploaded.set(imageId, file);
    toAdd.push(imageId);
    addReady(first ? 1 : addEvery);
    first = false;
    return imageId;
  }, {
    atOnce, tries, wait, signal: stop.signal,
    onChange: (state) => {
      failed = state.failed.filter(({ file }) => work.files.has(file)).map(({ file, message }) => ({ name: file.name, message }));
      tell();
    },
  });
  addReady(1);
  await adding;
  signal.removeEventListener("abort", leave);
  tell();
}
