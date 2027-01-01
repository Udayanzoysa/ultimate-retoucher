import { basename, extname, join } from "node:path";
import { reasonText } from "../../shared/catalogue.ts";
import type { TemplateBody } from "../../shared/contract.ts";
import { RetouchError } from "../errors.ts";
import type { EarlyJob, ExporterOptions, Job } from "../exporter.ts";
import type { ExportChange, ExportRow, Held, Library, PhotoRow } from "../library.ts";
import { ServerError } from "../licence/server.ts";
import { NEEDS_SIGN_IN } from "../licence/words.ts";
import { isNoAnswer, OTHER_ACCOUNT, saysNotFound, sleep, type CloudClient } from "./cloud-client.ts";
import { accountOf, isForAll, isPriceChanged, isTrouble, mayHaveJob, runCloudRow, saidOf, SUPPORT_CHECKS, TRY_AGAIN, type Remote } from "./cloud-export.ts";
import { CloudFiles } from "./cloud-files.ts";
import { copyWithoutMetadata } from "./without-metadata.ts";

const NO_CONNECTION = "No connection to the server. Retouch4me Cloud photos wait and go on by themselves.";
const CANCEL_WAITS = "No connection to the server. Your cancel is sent when it is back.";
const CONNECTION_LOST = "The connection was lost while this photo was sent. Try again.";
const CANCELLED = "Cancelled.";
/** As our engine says it when the disk is full for the JPEG it makes to be sent. */
const DISK_FULL = "The disk is full. Free some space, then try again.";
export const CHARGED = "This photo was already being processed, so it is charged. Press Retry to get the result.";
/**
 * During the hold the server is asked whether it is there after these waits, in ms, and then each time after the last. A
 * cancel that the server has not answered is sent again after them too.
 */
const ASK_AGAIN = [15_000, 30_000, 60_000, 120_000, 300_000];
/** How long after a cancel a job may still be made for a quote whose end is not known, in ms. */
const LONGEST_QUOTE = 1_800_000;
/** How many cloud exports run at once: while nothing is said, and at most. */
const CLOUD_ROWS = 4;
const MOST_CLOUD_ROWS = 8;
/**
 * What a photo that is not a JPEG or PNG is sent as: at full size, without what its file says about the photographer and the
 * place. So is a JPEG or PNG of which no copy can be made (`copyToSend`).
 */
const TO_SEND: TemplateBody = {
  v: 1, fileType: "jpeg", quality: 95, bits: 8, compression: "none", layers: "flat", colourSpace: "srgb", size: { mode: "full" }, ppi: 300,
  sharpen: "none", metadata: "none", removeLocation: true, suffix: "", addNumber: false, folder: { mode: "beside" }, after: "nothing",
};

const now = () => new Date().toISOString();

/** A row would send something while the hold is on: it waits again. */
const isHeld = (error: unknown): boolean => error instanceof RetouchError && error.code === "cloud_held";

/** A row would send something while no one is signed in: it waits again. */
const isSignedOut = (error: unknown): boolean => error instanceof ServerError && error.code === "signed_out";

/** A row would start new work while this computer has no licence: it waits again. */
const isUnlicensed = (error: unknown): boolean => error instanceof RetouchError && error.code === "unlicensed";

/** A cancel the server does not know of yet. */
type Unsent = {
  /** The account that queued the row (`accountOf`). */
  account: string | null;
  /** The job, once it is known; until then it is looked for by the key of its submit. */
  jobId: string | null; key: string;
  /** From this time on, in ms, no job can come of that submit any more. */
  ends: number;
  controller: AbortController;
  /** Resolves when it has ended or is not sent any more; null while it is not sent. */
  sending: Promise<void> | null;
  /** How often it was planned to be sent again. */
  planned: number;
  /** Takes that back; null when it is not planned. */
  dropNext: (() => void) | null;
};

/** What the cloud's rows need of the export queue they are in (`Exporter`, which says what each does). */
export type CloudQueue = {
  library: Library;
  pool: Pick<ExporterOptions["pool"], "run">;
  cacheDir: string;
  /** Set when the app quits: nothing is started any more. */
  leaving: () => boolean;
  paused: () => boolean;
  /** Aborted when the engines have stopped after that: nothing is waited for any more. */
  closing: AbortSignal;
  onDisk: (path: string) => Promise<boolean>;
  templateOf: (row: ExportRow) => { template: TemplateBody };
  checkSpace: (folder: string, photo: PhotoRow, template: TemplateBody) => Promise<void>;
  source: (job: EarlyJob) => Promise<string>;
  anySource: (job: Job) => Promise<{ source: string; workingCopy: boolean }>;
  exportItem: (job: Job) => Promise<string>;
  writeFile: (job: Job, source: string, licensed: boolean) => Promise<string>;
  noteRawUsed: (photoId: string) => void;
  letGo: (job: EarlyJob) => Promise<void>;
  untilClosed: <T>(work: Promise<T>) => Promise<T>;
  untilAborted: <T>(signal: AbortSignal, work: Promise<T>) => Promise<T>;
  fail: (job: EarlyJob, error: unknown) => Promise<void>;
  lastWrite: (row: ExportRow, change: ExportChange) => Promise<void>;
  /** Shows a notice, and takes it back. */
  notify: (title: string) => void;
  unnotify: (title: string) => void;
  /** The title of the notice that shows now, or null. */
  noticeShown: () => string | null;
  /** Runs it after `ms`; the function it returns takes that back. */
  later: (run: () => void, ms: number) => () => void;
  /** Starts what waits. */
  drain: () => void;
  changed: (exportId: string) => void;
  log: (...args: unknown[]) => void;
};

/**
 * The export queue's rows for Retouch4me Cloud: how each runs (`runCloudRow`), ends and is cancelled. When the server
 * can't be reached they are held, and no others: a row that finds no answer waits again, none sends anything, and the
 * server is asked now and then whether it is there. When it is, they go on. The hold is not stored.
 * A row and its cancel belong to the account that queued it (`Remote.account`). While no one is signed in they wait; under
 * another account a row fails, and a cancel stays unsent until its own is back (`accountChanged`).
 * The account may be signed in while this computer has no licence: then rows that would start new work wait for that
 * (`cannotStart`), and cancels and the rows that have a job go on.
 */
export class CloudRows {
  private readonly cloud: ExporterOptions["cloud"];
  private readonly queue: CloudQueue;
  /** How many run at once. */
  readonly most: number;
  /** What goes on beside the rows that run: cancels on their way, files being deleted, the light question of the hold. */
  readonly work = new Set<Promise<void>>();
  /** While it is on no row sends anything. */
  private hold = false;
  /** The notice this hold gave last, or null: it gave none, or nothing waits. */
  private said: string | null = null;
  /** How often the server was asked in this hold. */
  private asked = 0;
  /** Takes the next light question back; null when none is planned. */
  private dropNext: (() => void) | null = null;
  /** The light question that is on its way: there is one at a time. Null as its answer: it was dropped. */
  private question: { controller: AbortController; answer: Promise<boolean | null> } | null = null;
  /** By export id. The row has it too (`remote.cancel`), for the next start. */
  private readonly unsent = new Map<string, Unsent>();
  /** The account the queue last went on for; undefined until the start is over (`recover`). */
  private known: string | null | undefined;
  /** Whether there was a licence when it was last looked which rows may start. */
  private licensed = true;
  /** The rows whose submit may have been sent, and of which the server had no job: without a licence they wait too. */
  private readonly jobless = new Set<string>();
  /** By batch id: the refusal that holds for all of it. */
  private readonly refused = new Map<string, RetouchError>();
  /** By batch id: the first request of one of its rows, on its way. Never rejects. */
  private readonly opening = new Map<string, Promise<void>>();

  constructor(cloud: ExporterOptions["cloud"], queue: CloudQueue) {
    this.cloud = cloud;
    this.queue = queue;
    this.most = Math.min(MOST_CLOUD_ROWS, Math.max(1, Math.trunc(cloud?.most ?? CLOUD_ROWS)));
  }

  /** The time of this computer, in ms. */
  private now(): number {
    return (this.cloud?.now ?? Date.now)();
  }

  // ---------------------------------------------------------------- the account

  /** The id of the signed-in account; null when no one is. */
  get accountId(): string | null {
    return this.cloud?.client.accountId ?? null;
  }

  /** Whether another account than this one is signed in. */
  private isAnothers(account: string | null): boolean {
    return this.accountId !== null && this.accountId !== account;
  }

  /** Throws when the row is the cloud's and another account than the one that queued it is signed in. */
  checkAccount({ engine, remote }: Pick<ExportRow, "engine" | "remote">): void {
    if (this.cloud && engine !== "local" && this.isAnothers(accountOf(remote))) throw new RetouchError("other_account", OTHER_ACCOUNT);
  }

  /** Throws when the row can't be tried again now: it is another account's, or no account is known and Retry would drop its unsent cancel. */
  checkRetry(row: Pick<ExportRow, "engine" | "remote">): void {
    this.checkAccount(row);
    if (this.cloud && this.accountId === null && row.remote?.cancel === "pending") throw new RetouchError("licence_required", NEEDS_SIGN_IN);
  }

  /**
   * The licence changed. When another account is signed in now, or none, its cancels are sent and what waited goes on;
   * when only the licence came or went, the rows that wait for one do.
   */
  accountChanged(): void {
    if (this.known === undefined || !this.cloud) return;
    const other = this.known !== this.accountId;
    if (!other && this.licensed === this.cloud.client.licensed) return;
    this.known = this.accountId;
    this.jobless.clear();
    if (other && this.known !== null && !this.hold) this.sendAll();
    this.sayWhatWaits();
    this.queue.drain();
  }

  private filesOf(exportId: string, photoId: string): CloudFiles {
    return new CloudFiles(join(this.queue.cacheDir, photoId), exportId);
  }

  /**
   * Runs an item on Retouch4me Cloud (`runCloudRow`). It has one of our engines only while the file to send and the
   * final file are made. What would stop the final file is looked at before anything is sent.
   */
  async run(job: EarlyJob): Promise<string> {
    const { queue } = this;
    const { row, photo, folder, signal, running } = job;
    if (!this.cloud) throw new RetouchError("cloud_off", reasonText("cloud_off"));
    this.checkAccount(row);
    this.jobless.delete(row.id);
    if (row.retouch !== null || !row.selection) throw new Error("This cloud export was not queued as one.");
    const { template } = queue.templateOf(row);
    /** Borrows an engine for `work`. */
    const engined = <T>(work: (job: Job) => Promise<T>) => queue.pool.run(photo.id, (engine) => {
      if (signal.aborted) throw new RetouchError("cancelled", CANCELLED);
      return work(Object.assign(job, { engine }));
    });
    // With no tool to run there is nothing to send: as on our own engine, the photo is only exported.
    if (row.selection.tools.length === 0) return engined((mine) => queue.exportItem(mine));
    await queue.checkSpace(folder, photo, template);
    const files = this.filesOf(row.id, photo.id);
    let placed: string | null = null;
    await runCloudRow(row, {
      client: this.cloud.client.forAccount(accountOf(row.remote)),
      sleep: this.cloud.sleep ?? sleep,
      now: () => this.now(),
      signal,
      untilClosed: (work) => queue.untilClosed(work),
      mayAsk: () => {
        if (this.hold) throw new RetouchError("cloud_held", NO_CONNECTION);
      },
      first: (ask) => this.first(row.batchId, signal, ask),
      noJob: () => this.jobless.add(row.id),
      save: (remote) => {
        queue.library.updateExport(row.id, { remote });
        running.row = { ...running.row, remote };
      },
      source: async (made) => {
        if (photo.format === "jpeg" || photo.format === "png") {
          made = false; // the customer may have saved the photo anew since: what is sent is made of it as it is now
          const copy = photo.format === "png" ? files.sentPng : files.sent;
          if (await this.copyToSend(job, files, photo.format, copy)) return { path: copy, name: photo.name };
        }
        const name = `${basename(photo.name, extname(photo.name))}.jpg`;
        if (!made || !(await queue.onDisk(files.sent))) await engined((mine) => this.makeToSend(mine, files));
        return { path: files.sent, name };
      },
      sent: () => this.removeSent(files),
      result: () => files.result(),
      keep: (fetch) => files.keep(fetch),
      forget: () => files.removeResult().catch((error: unknown) => queue.log("Could not delete the result of a cloud export:", error)),
      place: async (picture) => { placed = await engined((mine) => queue.writeFile(mine, picture, false)); },
    });
    await this.remove(files);
    return placed!;
  }

  /**
   * Makes the copy of a JPEG or PNG that is sent: the same picture, without what the file says about the camera, the
   * photographer and the place. False: the file has something that is not understood. It is never sent as it is, so our
   * engine makes a JPEG of it then, as of every other format.
   */
  private async copyToSend(job: EarlyJob, files: CloudFiles, format: "jpeg" | "png", copy: string): Promise<boolean> {
    const source = await this.queue.source(job);
    try {
      await files.makeFolder();
      return await copyWithoutMetadata(format, source, copy, job.signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw new RetouchError("cache_full", DISK_FULL);
      throw error;
    }
  }

  private async makeToSend(job: Job, files: CloudFiles): Promise<void> {
    const { queue } = this;
    const { source, workingCopy } = await queue.anySource(job);
    await files.makeFolder();
    await queue.untilClosed(job.engine.request("export", { source, template: TO_SEND, part: files.sent }, { priority: "background", signal: job.signal }));
    if (job.signal.aborted) throw new RetouchError("cancelled", CANCELLED);
    if (workingCopy) queue.noteRawUsed(job.photo.id);
    await queue.letGo(job); // the wait for the server may be long
  }

  /**
   * Runs the first request of a row. A batch's rows send theirs one after another, so a refusal that holds for the batch
   * reaches the others before they have sent any.
   */
  private async first<T>(batchId: string, signal: AbortSignal, ask: () => Promise<T>): Promise<T> {
    for (let other; (other = this.opening.get(batchId)); ) await this.queue.untilAborted(signal, other);
    const refusal = this.refused.get(batchId);
    if (refusal) throw refusal;
    const mine = ask().catch((error: unknown) => {
      if (isForAll(error) || isPriceChanged(error)) this.refuseBatch(batchId, error);
      throw error;
    });
    this.opening.set(batchId, mine.then(() => undefined, () => undefined).then(() => { this.opening.delete(batchId); }));
    return mine;
  }

  /** An item that did not end well: it waits again when only the connection, a sign-in or the licence is missing, else it fails, and never runs on our engine. */
  async fail(job: EarlyJob, error: unknown): Promise<void> {
    const { queue } = this;
    const { row, running } = job;
    const lost = isNoAnswer(error);
    const waits = isHeld(error) || isSignedOut(error) || isUnlicensed(error) || (lost && !(await queue.untilAborted(job.signal, this.serverIsThere()).catch(() => false)));
    if (queue.leaving() || job.signal.aborted) {
      await queue.fail(job, error);
      if (running.cancelled) this.drop(running.row, row.photoId);
      this.sayWhatWaits();
      return;
    }
    if (waits) {
      await queue.lastWrite(row, { status: "waiting", message: null, startedAt: null, finishedAt: null });
      return;
    }
    if (isForAll(error)) this.refuseBatch(row.batchId, error);
    else if (isPriceChanged(error)) this.cloud?.onRefused?.();
    await this.removeSent(this.filesOf(row.id, row.photoId)); // a Retry makes it again
    await queue.fail(job, lost ? new RetouchError("cloud_no_answer", CONNECTION_LOST) : saidOf(error));
    if (running.cancelled) this.drop(running.row, row.photoId); // cancelled while its file was deleted
  }

  /** The refusal holds for the whole batch: the items that sent nothing yet fail with it, unsent. */
  private refuseBatch(batchId: string, error: unknown): void {
    const said = saidOf(error) as RetouchError;
    this.refused.set(batchId, said);
    try {
      for (const id of this.queue.library.failUnsent(batchId, said.message, now())) this.queue.changed(id);
      this.cloud?.onRefused?.();
    } catch (error) {
      this.queue.log("The rest of a refused batch could not be marked:", error);
    }
  }

  // ---------------------------------------------------------------- the hold

  /** Whether the hold is on. */
  get held(): boolean {
    return this.hold;
  }

  /** Whether no row can start now: the hold is on, or no one is signed in. */
  get waits(): boolean {
    return this.hold || (this.cloud !== undefined && this.accountId === null);
  }

  /**
   * The waiting rows that can't start now: all of the cloud's (`waits`), or without a licence those that would start new
   * work. Undefined: none is held.
   */
  cannotStart(): Held | undefined {
    if (!this.cloud) return undefined;
    this.licensed = this.cloud.client.licensed;
    if (this.waits) return { engine: "retouch4me" };
    return this.licensed ? undefined : { engine: "retouch4me", newWork: { and: [...this.jobless] } };
  }

  /**
   * After a request without an answer: whether the server answers a light question, so that the trouble is the request's
   * own. When it does not, the hold begins. Nothing is asked during the hold, or while the queue is paused.
   */
  private async serverIsThere(): Promise<boolean> {
    if (this.hold || this.queue.paused() || this.queue.leaving()) return false;
    const answer = await this.ask();
    if (answer === false) this.startHold();
    return answer === true;
  }

  private ask(): Promise<boolean | null> {
    if (this.question) return this.question.answer;
    const controller = new AbortController();
    const answer = this.cloud!.client.answers(controller.signal).then((there) => {
      if (controller.signal.aborted) return null;
      this.question = null;
      return there;
    });
    this.question = { controller, answer };
    return answer;
  }

  private startHold(): void {
    if (this.hold || this.queue.paused() || this.queue.leaving()) return;
    this.hold = true;
    this.asked = 0;
    this.said = this.whatWaits();
    if (this.said !== null) this.queue.notify(this.said);
    this.askLater();
  }

  /** The notice that fits what waits for the end of the hold; null when nothing does. */
  private whatWaits(): string | null {
    try {
      if (this.queue.library.unfinishedEngines().includes("retouch4me")) return NO_CONNECTION;
    } catch {
      return NO_CONNECTION; // the library can't be read now, and photos are what waits mostly
    }
    return [...this.unsent.values()].some(({ account }) => !this.isAnothers(account)) ? CANCEL_WAITS : null;
  }

  /**
   * During the hold, after a change of what waits: the hold's notice fits it again. One that another notice replaced, or
   * that was dismissed, comes back only with a light question (`again`), and never over another notice.
   */
  sayWhatWaits(again = false): void {
    if (!this.hold) return;
    const shown = this.queue.noticeShown();
    if (shown === null ? !again && this.said !== null : shown !== this.said) return;
    this.said = this.whatWaits();
    if (this.said === shown) return;
    if (this.said !== null) this.queue.notify(this.said);
    else if (shown !== null) this.queue.unnotify(shown);
  }

  private askLater(): void {
    const wait = ASK_AGAIN[Math.min(this.asked, ASK_AGAIN.length - 1)]!;
    this.asked += 1;
    this.dropNext = this.queue.later(() => {
      this.dropNext = null;
      this.track(this.askAgain());
    }, wait);
  }

  private async askAgain(): Promise<void> {
    const answer = await this.ask();
    if (answer === null) return;
    if (!answer) {
      this.askLater();
      this.sayWhatWaits(true);
      return;
    }
    this.tryNow();
    this.queue.drain();
  }

  /**
   * The customer paused the queue, or the app closes: the hold ends and nothing is asked any more. The cancels that waited
   * for its end are sent a little later: a pause is for the photos. When the app closes they stay on their rows.
   */
  stopAsking(): void {
    this.dropNext?.();
    this.dropNext = null;
    this.question?.controller.abort();
    this.question = null;
    if (this.hold) {
      this.hold = false;
      if (this.said !== null) this.queue.unnotify(this.said);
    }
    for (const [exportId, cancel] of this.unsent) {
      if (this.queue.leaving()) this.dropPlan(cancel);
      else this.sendLater(exportId, cancel);
    }
  }

  /** The hold ends at once, if it is on, and the cancels that wait are sent. The caller then starts the rows. */
  tryNow(): void {
    this.stopAsking();
    this.sendAll();
  }

  /** Sends every cancel that is not on its way, now. */
  private sendAll(): void {
    for (const [exportId, cancel] of this.unsent) {
      cancel.planned = 0;
      if (!cancel.sending) this.send(exportId, cancel);
    }
  }

  // ---------------------------------------------------------------- cancel and Retry

  /**
   * An item was cancelled: its files here are deleted, and the server is asked to cancel its job, if it has one or may
   * have one. The row keeps the cancel until the server has answered it.
   */
  drop(row: Pick<ExportRow, "id" | "remote">, photoId: string | null): void {
    if (photoId !== null) this.track(this.removeFiles(row.id, photoId));
    const remote = this.note(row);
    if (remote) this.cancelJob(row.id, remote);
  }

  /**
   * Writes on the row that it was cancelled, when the server has or may have a job of it. This is done as soon as a running
   * item is cancelled: the answer to its submit may take a while, and the app may end before. Returns what was written.
   */
  note({ id, remote }: Pick<ExportRow, "id" | "remote">): Partial<Remote> | null {
    if (!this.cloud || !mayHaveJob(remote)) return null;
    const stored = remote as Partial<Remote>;
    const noted: Partial<Remote> = { ...stored, quoteEnds: stored.quoteEnds ?? new Date(this.now() + LONGEST_QUOTE).toISOString(), cancel: "pending" };
    try {
      this.queue.library.updateExport(id, { remote: noted });
    } catch (error) {
      this.queue.log("The cancel of a Retouch4me Cloud job could not be saved:", error);
    }
    return noted;
  }

  /** At start: the cancels that the last run could not send. */
  recover(): void {
    this.known = this.accountId;
    if (!this.cloud) return;
    for (const { id, remote } of this.queue.library.pendingCancels()) this.cancelJob(id, remote);
  }

  private cancelJob(exportId: string, remote: Partial<Remote>): void {
    const { jobId, key, quoteEnds } = remote;
    const cancel: Unsent = {
      account: accountOf(remote), jobId: jobId ?? null, key: key ?? "", ends: Date.parse(quoteEnds ?? ""), controller: new AbortController(), sending: null, planned: 0, dropNext: null,
    };
    this.unsent.set(exportId, cancel);
    if (!this.hold) this.send(exportId, cancel);
  }

  private send(exportId: string, cancel: Unsent): void {
    if (this.queue.leaving()) return;
    this.dropPlan(cancel);
    cancel.sending = this.sendCancel(exportId, cancel)
      .catch((error: unknown) => this.queue.log("A Retouch4me Cloud job was not cancelled:", error))
      .then(() => {
        cancel.sending = null;
        this.sendLater(exportId, cancel);
      });
    this.track(cancel.sending);
  }

  /**
   * Plans to send a cancel again that the server has not answered. During the hold it waits for the end of that instead,
   * and under another account for its own.
   */
  private sendLater(exportId: string, cancel: Unsent): void {
    const over = this.unsent.get(exportId) !== cancel || cancel.controller.signal.aborted;
    if (over || cancel.sending || cancel.dropNext || this.isAnothers(cancel.account) || this.hold || this.queue.leaving()) return;
    const wait = ASK_AGAIN[Math.min(cancel.planned, ASK_AGAIN.length - 1)]!;
    cancel.planned += 1;
    cancel.dropNext = this.queue.later(() => {
      cancel.dropNext = null;
      if (!this.hold) this.send(exportId, cancel);
    }, wait);
  }

  private dropPlan(cancel: Unsent): void {
    cancel.dropNext?.();
    cancel.dropNext = null;
  }

  /** Sends the cancel, and again after a wait when it gets no answer. One that can't be sent yet stays on the row. */
  private async sendCancel(exportId: string, cancel: Unsent): Promise<void> {
    const signal = AbortSignal.any([cancel.controller.signal, this.queue.closing]);
    for (const wait of [...TRY_AGAIN, null]) {
      if (this.hold || signal.aborted || this.isAnothers(cancel.account)) return;
      try {
        const message = await this.askToCancel(exportId, cancel, signal);
        if (message === null) return;
        this.write(exportId, { cancel: undefined }, message);
        this.unsent.delete(exportId);
        return;
      } catch (error) {
        if (signal.aborted) return;
        if (!isTrouble(error)) throw error;
        if (wait === null) {
          if (isNoAnswer(error)) await this.queue.untilAborted(signal, this.serverIsThere()).catch(() => false);
          return;
        }
        await (this.cloud!.sleep ?? sleep)(wait, signal).catch(() => undefined);
      }
    }
  }

  /**
   * Asks the server to cancel the job, which is first looked for by its key when it is not known. Returns what the row says
   * then: a job the server can't stop any more ends there, and is charged. Null: there is no job, but there may be one yet.
   */
  private async askToCancel(exportId: string, cancel: Unsent, signal: AbortSignal): Promise<string | null> {
    const client = this.cloud!.client.forAccount(cancel.account);
    if (cancel.jobId === null) {
      const asked = this.now();
      const job = await client.jobByKey(cancel.key, signal);
      if (!job) return asked >= cancel.ends ? CANCELLED : null;
      cancel.jobId = job.id;
      this.write(exportId, { jobId: job.id, step: "poll" });
    }
    try {
      await this.queue.untilClosed(client.cancel(cancel.jobId, signal));
      return CANCELLED;
    } catch (error) {
      if (!(error instanceof ServerError)) throw error;
      if (saysNotFound(error)) return CANCELLED;
      if (error.code === "job_running") return CHARGED;
      if (error.code !== "job_finished") throw error;
    }
    const { status, failureMessage } = await client.job(cancel.jobId, signal);
    return status === "failed" || status === "cancelled" ? CANCELLED : status === "needs_review" ? failureMessage ?? SUPPORT_CHECKS : CHARGED;
  }

  /** Writes what the server said of a cancel: on the row, or where the cancel is kept when the row is gone with its session. */
  private write(exportId: string, change: Partial<Remote>, message?: string): void {
    const { library } = this.queue;
    const row = library.export(exportId);
    if (!row) return library.updateKeptCancel(exportId, "cancel" in change ? null : change);
    library.updateExport(exportId, { remote: { ...row.remote, ...change }, ...(row.status === "stopped" ? { message } : {}) });
    this.queue.changed(exportId);
  }

  /**
   * Right before these rows wait again, after `beforeRetry`: as with `checkRetry`, by the account that is signed in now.
   * When one is refused none is tried again, and the cancels that `beforeRetry` dropped are kept.
   */
  checkRetries(ids: string[]): void {
    const rows = ids.map((id) => this.queue.library.export(id)).filter((row) => row !== null);
    try {
      for (const row of rows) this.checkRetry(row);
    } catch (error) {
      for (const { id, remote } of rows) if (remote?.cancel === "pending" && !this.unsent.has(id)) this.cancelJob(id, remote);
      throw error;
    }
  }

  /**
   * Before these rows are tried again: their batches are no longer refused, a cancel that is not on its way is dropped, and
   * one that is, is waited for. `Library.requeueExports` takes it off the row.
   */
  async beforeRetry(rows: Pick<ExportRow, "id" | "batchId">[]): Promise<void> {
    for (const { batchId } of rows) this.refused.delete(batchId);
    await Promise.all(rows.map(async ({ id }) => {
      const cancel = this.unsent.get(id);
      if (!cancel) return;
      cancel.controller.abort();
      this.dropPlan(cancel);
      await cancel.sending;
      this.unsent.delete(id);
    }));
  }

  // ---------------------------------------------------------------- files

  private track(work: Promise<void>): void {
    this.work.add(work);
    void work.then(() => this.work.delete(work));
  }

  /** Deletes the files an item keeps in its photo's cache folder. */
  removeFiles(exportId: string, photoId: string): Promise<void> {
    return this.remove(this.filesOf(exportId, photoId));
  }

  private async removeSent(files: CloudFiles): Promise<void> {
    await files.removeSent().catch((error: unknown) => this.queue.log("Could not delete the file a cloud export sent:", error));
  }

  private async remove(files: CloudFiles): Promise<void> {
    await files.remove().catch((error: unknown) => this.queue.log("Could not delete the files of a cloud export:", error));
  }
}
