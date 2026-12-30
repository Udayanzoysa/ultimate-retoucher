import { mkdir } from "node:fs/promises";
import { selectionRequest } from "../shared/selection.ts";
import type { Capabilities } from "./cloud/capabilities.ts";
import { saysNotFound, type CloudClient, type Job } from "./cloud/cloud-client.ts";
import { mayHaveJob, saidOf, type Remote } from "./cloud/cloud-export.ts";
import type { EngineChoice } from "./engine-choice.ts";
import { RetouchError } from "./errors.ts";
import { selectionOf, type Exporter } from "./exporter.ts";
import { idArg } from "./ipc-args.ts";
import type { ExportRow, Library } from "./library.ts";
import type { Licence } from "./licence/licence.ts";
import { ServerError } from "./licence/server.ts";
import { premiumPreviewFolder, premiumPreviewOf, premiumTemplate, premiumTemplateId } from "./premium-preview.ts";
import { premiumQuestion, type Question } from "./questions.ts";

export type PremiumStartOptions = {
  library: Library;
  exporter: Pick<Exporter, "exportPhotos" | "retry">;
  engineChoice: Pick<EngineChoice, "requireAllowed">;
  capabilities: Pick<Capabilities, "get">;
  licence: Pick<Licence, "accountId">;
  cloud: Pick<CloudClient, "forAccount">;
  /** Shows the question; true only when the customer goes ahead. */
  agrees: (question: Question) => Promise<boolean>;
  /** The folder of the photos' caches: the preview goes in the photo's own. */
  cacheDir: string;
};

/**
 * Process Premium, the editor's button: the photo with its tools goes to the cloud for a preview, after a question with
 * the price. When the last try failed or was cancelled, the server is asked first how its job stands: one that gives the
 * result, or still may, is only taken up again, so it is not paid twice, and nothing is asked. When it fails after that,
 * it is said, and the next press asks; Retry in the queue would make a new job. When the server can't say, that is the
 * answer, and no new job is made. A finished preview whose file is gone is not looked at: it costs again, after the question.
 */
export class PremiumStart {
  readonly #o: PremiumStartOptions;
  /** The photos whose press is still being answered: one at a time each. */
  readonly #starting = new Set<string>();

  constructor(o: PremiumStartOptions) {
    this.#o = o;
  }

  /** True when something was queued, false when there was nothing to do or the customer said No. Throws the reason when it can't start. */
  async start(photoId: unknown): Promise<boolean> {
    const { library, exporter, engineChoice, capabilities, licence, cloud, agrees, cacheDir } = this.#o;
    const id = idArg(photoId);
    if (this.#starting.has(id)) return false;
    const photo = library.photo(id);
    const { accountId } = licence;
    const templateId = photo && premiumTemplateId(photo);
    if (!photo || !templateId || library.sessionEngine(photo.sessionId) !== "retouch4me") {
      throw new RetouchError("premium_selection", "Turn on at least one Premium tool for this photo.");
    }
    /** Whether it is still this photo with these tools, for this account, and no try of it waits, works or is ready. */
    const wanted = (): boolean => {
      const current = library.photo(id);
      if (!current || premiumTemplateId(current) !== templateId || licence.accountId !== accountId ||
          library.sessionEngine(current.sessionId) !== "retouch4me") return false;
      const status = premiumPreviewOf(library, current, accountId, cacheDir)?.status;
      return status !== "waiting" && status !== "working" && status !== "done";
    };
    const folder = premiumPreviewFolder(cacheDir, id);
    /** Makes the preview's folder and runs `queue`, when it is still wanted. */
    const begin = async (queue: () => unknown): Promise<boolean> => {
      await mkdir(folder, { recursive: true });
      if (!wanted()) return false;
      await queue();
      return true;
    };
    this.#starting.add(id);
    try {
      await engineChoice.requireAllowed("retouch4me");
      if (!accountId || !wanted()) return false;
      const client = cloud.forAccount(accountId);
      const lastTry = () => lastTryOf(library, library.latestPremiumPreview(id, templateId, accountId), client);
      const before = await lastTry();
      if (before?.hasJob) return await begin(() => exporter.retry(before.row.id, true));
      const quote = await client.quote(selectionRequest(selectionOf(photo, "retouch4me")), 1);
      if (!quote.enough) throw new RetouchError("insufficient_credits", "You do not have enough credits for this Premium result.");
      const facts = await capabilities.get();
      if (!(await agrees(premiumQuestion(quote.unitCredits, facts.cloud.simulated))) || !wanted()) return false;
      // The price and the answer may have taken long, so the last try is looked at again right before anything is paid.
      const last = await lastTry();
      // The same row again, so that no older one in the queue can be paid beside a new one, and a submit that may still be
      // on its way makes no second job. A row takes no price but its own: at another one, or without one, a new row is made.
      if (last && (last.hasJob || last.row.remote?.unitCredits === quote.unitCredits)) return await begin(() => exporter.retry(last.row.id, last.hasJob));
      return await begin(() => exporter.exportPhotos([id], premiumTemplate(templateId, folder), "retouch4me", quote.unitCredits));
    } finally {
      this.#starting.delete(id);
    }
  }
}

/** Whether the server refuses to cancel a job because it is being processed, or has ended. */
const hasBegun = (error: unknown): boolean => error instanceof ServerError && (error.code === "job_running" || error.code === "job_finished");

/**
 * The last try of a photo, when it failed or was cancelled and can be tried again; null when there is none, or when the
 * server no longer has its job. `hasJob`: that job gives the result, or still may. Without it nothing of the try has been charged.
 * Throws, in words for the customer, when the server can't say how the job stands.
 */
async function lastTryOf(library: Library, row: ExportRow | null, client: CloudClient): Promise<{ row: ExportRow; hasJob: boolean } | null> {
  if (!row || (row.status !== "failed" && row.status !== "stopped")) return null;
  if (!mayHaveJob(row.remote)) return { row, hasJob: false };
  const { jobId, key } = row.remote as Remote;
  const look = () => (jobId === null || jobId === undefined ? client.jobByKey(key) : client.job(jobId));
  let job: Job | null;
  try {
    job = await look();
    // The customer cancelled it, but the server does not know that yet. It is told now: then nothing can be charged while
    // the question stands, and the credits held for this job are free again. One that has just begun is taken up.
    if (job?.status === "queued" && library.export(row.id)?.remote?.cancel === "pending") {
      await client.cancel(job.id).catch((error: unknown) => { if (!hasBegun(error)) throw error; });
      job = await look();
    }
  } catch (error) {
    if (saysNotFound(error)) return null; // a job the server had, and has no more
    throw saidOf(error);
  }
  if (job === null) return { row, hasJob: false };
  const hasJob = job.status !== "failed" && job.status !== "cancelled";
  // Found by its key: Retry makes a new job only when the row has the id of the one that failed or was cancelled.
  const current = library.export(row.id);
  if (!hasJob && current?.status === row.status && typeof current.remote?.jobId !== "string") {
    library.updateExport(row.id, { remote: { ...current.remote, jobId: job.id, step: "poll" } });
  }
  return { row, hasJob };
}
