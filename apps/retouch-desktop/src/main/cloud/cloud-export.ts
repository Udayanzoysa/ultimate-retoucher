import { selectionRequest } from "../../shared/selection.ts";
import { RetouchError } from "../errors.ts";
import type { ExportRow } from "../library.ts";
import { ServerError } from "../licence/server.ts";
import { isNoAnswer, type CloudClient, type Job, type Quote, type Sleep } from "./cloud-client.ts";

/** What a cloud row has to do next. It is on the row before the step begins, so a restart goes on from there. */
export type CloudStep = "quote" | "source" | "upload" | "submit" | "poll" | "download" | "place";
/**
 * Where a cloud row stands (`export.remote`). `unitCredits` is its price: the one the Export box showed, which is there
 * from the start, or else the first that was quoted.
 */
export type Remote = {
  /** The id of the account that queued it, and nothing else of that account: only for it a request is sent (`CloudClient.forAccount`). */
  account?: string;
  step: CloudStep; key: string;
  quoteId: string | null; unitCredits: number | null; imageId: string | null; jobId: string | null;
  /** When the quote is over, as an ISO time of this computer: from then on the server makes no job for it. */
  quoteEnds?: string;
  /** The number of the try that `key` is for; absent, it is the first. */
  attempt?: number;
  /** Retry was pressed and the server has not said since how the job stands. */
  retry?: true;
  /** The row was cancelled, and the server does not know it yet. */
  cancel?: "pending";
};

/** One key for one try: a new one is made only when the server says that the job of the last has failed or was cancelled. */
const keyOf = (rowId: string, attempt = 1): string => (attempt === 1 ? `export:${rowId}` : `export:${rowId}:r${attempt}`);
/** Whether the row has sent the server nothing that it keeps. `Library.failUnsent` has the same rule. */
const hasSentNothing = ({ quoteId, imageId, jobId }: Remote): boolean => quoteId === null && imageId === null && jobId === null;

/**
 * Whether the server has a job of the row, or may have one: a submit was sent, or may have been, and no answer said so.
 * The step is `submit` from before the first submit until its job is known, or until the server refuses it, and it
 * refuses none that has made a job.
 */
export function mayHaveJob(remote: Partial<Remote> | null): boolean {
  return typeof remote?.jobId === "string" || (remote?.step === "submit" && typeof remote.key === "string");
}

/** The account that queued a row. Null when the row does not say: then no account may send anything for it. */
export const accountOf = (remote: Record<string, unknown> | Partial<Remote> | null): string | null =>
  typeof remote?.account === "string" ? remote.account : null;

/** What the exporter gives a cloud row to work with. */
export type CloudRowDeps = {
  client: Pick<CloudClient, "licensed" | "upload" | "quote" | "submit" | "job" | "jobByKey" | "download">;
  sleep: Sleep;
  /** The time of this computer, in ms. */
  now: () => number;
  /** Aborted when the row is cancelled or the app quits. */
  signal: AbortSignal;
  /** The promise, but refused as soon as the app quits. */
  untilClosed: <T>(work: Promise<T>) => Promise<T>;
  /** Called before every request; throws when none may be sent now. */
  mayAsk: () => void;
  /** Runs the first request of a row that has sent nothing, unless its batch was refused meanwhile: then it throws that. */
  first: <T>(ask: () => Promise<T>) => Promise<T>;
  /** The server has no job of the row's key: until there is a licence there is nothing more to do for it. */
  noJob: () => void;
  /** Writes where the row stands. */
  save: (remote: Remote) => void;
  /** The file to send and its name. `made`: an earlier run made it, and it may be used again when it is still there. */
  source: (made: boolean) => Promise<{ path: string; name: string }>;
  /** The file was sent: a copy made for it is of no more use. Never rejects. */
  sent: () => Promise<void>;
  /** The picture an earlier run downloaded, or null. */
  result: () => Promise<string | null>;
  /** Keeps the downloaded picture. `fetch` writes it to the path it is given. */
  keep: (fetch: (path: string) => Promise<void>) => Promise<string>;
  /** Deletes the kept picture. */
  forget: () => Promise<void>;
  /** Our engine writes the final file from the picture, and the file gets its name. */
  place: (picture: string) => Promise<void>;
};

const FIRST_POLL_MS = 2000;
const SLOWER = 1.5;
const LAST_POLL_MS = 20_000;
/** A request that finds no connection, or a server that fails, is sent again after these waits, in ms. */
export const TRY_AGAIN = [5000, 15_000];

const NOT_ENOUGH = "There are not enough credits for this photo. Buy credits, then try again.";
export const PRICE_CHANGED = "The price changed. Check the export box and start again.";
const NEEDS_REVIEW = "Retouch4me Cloud did not confirm this photo. Support will check it; it is not charged twice.";
export const SUPPORT_CHECKS = "Support will check this photo.";
const TOO_LARGE = "This photo is too large for Retouch4me Cloud.";
const CLOUD_FAILED = "Retouch4me Cloud couldn’t finish this photo.";
export const CLOUD_CANCELLED = "This photo was cancelled in Retouch4me Cloud. Export it again to start over.";

/** Refusals that hold for every photo of a batch. */
const FOR_ALL: ReadonlySet<string> = new Set([
  "pro_required", "cloud_off", "vendor_unconfigured", "insufficient_credits", "app_session_invalid", "computer_blocked",
  "app_too_old", "no_place", "other_account",
]);
/** What our engine says of a picture it can't use, or that ends it. A full disk may be told the same way: then a good picture is downloaded once more. */
const UNREAD: ReadonlySet<string> = new Set(["refused", "failed", "bad_request", "engine_stopped"]);
const codeOf = (error: unknown) => (error instanceof ServerError || error instanceof RetouchError ? error.code : null);
export const isForAll = (error: unknown): boolean => FOR_ALL.has(codeOf(error) ?? "");
export const isPriceChanged = (error: unknown): boolean => codeOf(error) === "price_changed";
/** Whether the same request may do better a little later: it got no answer, or the server failed. */
export const isTrouble = (error: unknown): boolean =>
  isNoAnswer(error) || (error instanceof ServerError && error.code === "server_error" && (error.status < 400 || error.status >= 500));

const fieldErrorsOf = (error: unknown): unknown => (error instanceof ServerError && error.code === "validation_error" ? error.extras.fieldErrors : null);

/** The first text in the server's `fieldErrors`: lists and objects of texts, as deep as the fields are. */
function firstText(errors: unknown): string | null {
  if (typeof errors === "string") return errors === "" ? null : errors;
  if (typeof errors !== "object" || errors === null) return null;
  for (const part of Object.values(errors)) {
    const text = firstText(part);
    if (text !== null) return text;
  }
  return null;
}

/** The server's refusal with the words the customer is shown; another error as it is. */
export function saidOf(error: unknown): unknown {
  if (!(error instanceof ServerError)) return error;
  return new RetouchError(error.code, error.status === 413 ? TOO_LARGE : firstText(fieldErrorsOf(error)) ?? error.message);
}

/** The words for a job that ended without a result. */
function endOf(job: Job): RetouchError {
  if (job.status === "needs_review") return new RetouchError("cloud_needs_review", NEEDS_REVIEW);
  return new RetouchError(`cloud_${job.status}`, job.failureMessage ?? (job.status === "cancelled" ? CLOUD_CANCELLED : CLOUD_FAILED));
}

/**
 * Runs one export row on Retouch4me Cloud: quote, upload, job, result, final file. It goes on from the step the row has
 * stored. A job has one key (`keyOf`), so however often the row runs there is one job and one charge; only a Retry of a job
 * that the server says has failed or was cancelled makes another. While this computer has no licence the client refuses
 * new work (`unlicensed`), and a job whose submit may have been sent is only looked for by its key.
 * Rejects with a `RetouchError` or `ServerError` whose message is for the customer; the row is never run on our engine.
 */
export async function runCloudRow(row: Pick<ExportRow, "id" | "selection" | "remote">, deps: CloudRowDeps): Promise<void> {
  const { client, signal } = deps;
  if (!row.selection || row.selection.engine !== "retouch4me") throw new Error("This cloud export has no selection.");
  const selection = selectionRequest(row.selection);
  const stored = row.remote as Partial<Remote> | null;
  const remote: Remote = {
    step: "quote", quoteId: null, unitCredits: null, imageId: null, jobId: null, ...stored, key: keyOf(row.id, stored?.attempt), cancel: undefined,
  };
  const at = (change: Partial<Remote>) => {
    Object.assign(remote, change);
    deps.save({ ...remote });
  };
  const goesOn = () => {
    if (signal.aborted) throw new RetouchError("cancelled", "Cancelled.");
  };
  /** A lost connection or a server in trouble is given a little time; asking again is safe at every step. */
  const tried = async <T>(ask: () => Promise<T>): Promise<T> => {
    for (const wait of [...TRY_AGAIN, null]) {
      goesOn();
      deps.mayAsk();
      try {
        return await ask();
      } catch (error) {
        if (wait === null || !isTrouble(error)) throw error;
        await deps.sleep(wait, signal);
      }
    }
    throw new Error("Not reached.");
  };

  /** Asks for a price. Another one than the row has is refused: the customer has not seen it. */
  const askPrice = async (): Promise<void> => {
    const { id, unitCredits, enough, endsIn }: Quote = await tried(() => client.quote(selection, 1, signal));
    if (remote.unitCredits !== null && unitCredits !== remote.unitCredits) throw new RetouchError("price_changed", PRICE_CHANGED);
    if (!enough) {
      at({ unitCredits });
      throw new RetouchError("insufficient_credits", NOT_ENOUGH);
    }
    const quoteEnds = endsIn === null ? undefined : new Date(deps.now() + endsIn).toISOString();
    at({ quoteId: id, unitCredits, quoteEnds, step: remote.imageId === null ? "source" : "submit" });
  };
  const quote = (): Promise<void> => (hasSentNothing(remote) ? deps.first(askPrice) : askPrice());
  const upload = async (): Promise<void> => {
    let made = remote.step === "upload";
    const { id } = await tried(async () => {
      at({ step: "source" }); // a file that is only half made when the app ends must not count as made
      const { path, name } = await deps.source(made); // at each try: a JPEG or PNG may have been saved anew meanwhile
      at({ step: "upload" });
      made = true;
      deps.mayAsk(); // our engine may have been long at it, and the connection may be gone by now
      return client.upload(path, name, signal);
    });
    at({ imageId: id, step: "submit" });
    await deps.sent();
  };
  const submit = (): Promise<Job> =>
    tried(() => deps.untilClosed(client.submit(remote.key, remote.imageId!, remote.quoteId!, selection, signal)));

  /** The job of the row's key. A quote that ran out is taken again at the same price, and a photo the server no longer has is sent again, once each. */
  const submitted = async (): Promise<Job> => {
    let quotedAgain = false;
    let sentAgain = false;
    for (;;) {
      try {
        return await submit();
      } catch (error) {
        const fields = fieldErrorsOf(error);
        if (codeOf(error) === "quote_changed" && !quotedAgain) {
          quotedAgain = true;
          at({ quoteId: null, step: "quote" });
          await quote();
        } else if (typeof fields === "object" && fields !== null && "imageId" in fields && !sentAgain) {
          sentAgain = true;
          at({ imageId: null, step: "source" });
          await upload();
        } else throw error;
      }
    }
  };
  /** Our engine gets the picture. One it can't read is not kept: a Retry downloads it again. */
  const place = async (picture: string): Promise<void> => {
    try {
      await deps.place(picture);
    } catch (error) {
      if (error instanceof RetouchError && UNREAD.has(error.code)) await deps.forget();
      throw error;
    }
  };

  const kept = remote.step === "place" ? await deps.result() : null;
  if (kept !== null) return place(kept);

  const ask = () => tried(() => client.job(remote.jobId!, signal));
  let job: Job | null = null;
  if (remote.jobId !== null) {
    job = await ask();
    if (remote.retry) {
      if (job.status === "failed" || job.status === "cancelled") {
        const attempt = (remote.attempt ?? 1) + 1;
        at({ attempt, key: keyOf(row.id, attempt), jobId: null, quoteId: null, step: "quote", retry: undefined });
        job = null;
      } else {
        at({ retry: undefined });
        if (job.status === "needs_review") throw new RetouchError("cloud_needs_review", job.failureMessage ?? SUPPORT_CHECKS);
      }
    }
  }
  if (remote.jobId === null && remote.step === "submit" && !client.licensed) {
    job = await tried(() => client.jobByKey(remote.key, signal));
    if (job) at({ jobId: job.id, step: "poll" });
    else deps.noJob();
  }
  if (remote.jobId === null) {
    if (remote.quoteId === null) {
      at({ step: "quote" });
      await quote();
    }
    if (remote.imageId === null) await upload();
    job = await submitted();
    // Stored also when the row was cancelled meanwhile: the exporter cancels the job by it.
    at({ jobId: job.id, step: "poll" });
  }
  job ??= await ask();
  for (let wait = FIRST_POLL_MS; job.status === "queued" || job.status === "processing"; wait = Math.min(LAST_POLL_MS, wait * SLOWER)) {
    goesOn();
    await deps.sleep(wait, signal);
    job = await ask();
  }
  const { outputId } = job;
  if (job.status !== "completed" || outputId === null) throw endOf(job);
  at({ step: "download" });
  const picture = await deps.keep((path) => tried(() => client.download(outputId, path, signal)));
  at({ step: "place" });
  await place(picture);
}
