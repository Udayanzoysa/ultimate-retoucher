import { ApiError } from "@founders/api-client";
import { creditCount } from "../../../components/balance-words.ts";
import { processingLabel, type CloudToolSpec, type EditingJob } from "../api.ts";
import { displayError } from "../display-error.ts";
import { modeWords, premiumDisclosure, type Capabilities, type EngineId } from "../engine/capabilities.ts";
import { costWords } from "../panel/sections.ts";
import type { SelectionMode } from "./draft.ts";
import type { Quote } from "./selection-api.ts";

const numbers = new Intl.NumberFormat("en-LK");

/** A processing mode as customers read it (Standard or Premium); Premium is marked when it is simulated. */
export function shownEngine(engine: EngineId, simulated: boolean): string {
  return processingLabel({ processingProvider: engine, isSimulated: engine === "retouch4me" && simulated });
}

/** Where a mode's photos go. Premium's line is the disclosure, with the processor's name. */
export function engineLine(engine: EngineId): string {
  return engine === "retouch4me" ? premiumDisclosure : "Standard is processed on our servers.";
}

/** The mode a job really ran with, whatever is chosen for the next edit. */
export function jobMode(job: Pick<EditingJob, "engine" | "processingProvider" | "isSimulated">): string {
  return processingLabel({ processingProvider: job.engine ?? job.processingProvider ?? "local", isSimulated: job.isSimulated });
}

/** The quoted price and the balance it is taken from, as the server sent them. */
export function quoteCostLine(quote: Pick<Quote, "totalCredits" | "simulated" | "balance">): string {
  return `Cost: ${creditWords(quote.totalCredits, quote.simulated)} · Your balance: ${creditCount(quote.balance)}`;
}

export function photosWords(count: number): string {
  return `${numbers.format(count)} ${count === 1 ? "photo" : "photos"}`;
}

/** `retry`: the price is for a batch's failed photos only. */
export function quoteTitle(mode: SelectionMode, retry = false): string {
  if (retry) return "Retry the failed photos?";
  return mode === "batch" ? "Start this batch?" : "Start this retouch?";
}

/** What a batch's quote is for, before its total. */
export function photosLine({ photoCount, unitCredits, balance }: Pick<Quote, "photoCount" | "unitCredits" | "balance">): string {
  const price = unitCredits ? `${costWords(unitCredits)} a photo` : costWords(unitCredits);
  return `${photosWords(photoCount)} · ${price} · Your balance: ${creditCount(balance)}`;
}

function toolName(id: string, capabilities: Capabilities | undefined): string {
  return capabilities?.tools.find((tool) => tool.id === id)?.name ?? id;
}

export function toolsLine(ids: readonly string[], capabilities: Capabilities | undefined): string {
  return ids.map((id) => toolName(id, capabilities)).join(", ");
}

const reasons: Record<string, string> = {
  amount_zero: "This tool is set to 0, so it is not applied.",
  no_marks: "no clothes are marked",
  needs_marks: "no clothes are marked",
  no_face: "no face found",
  no_face_found: "no face found",
  no_blemishes_found: "nothing to heal found",
  nothing_found: "nothing to change found",
  not_on_engine: "not available with Standard yet",
};

/** A reason is a code. A sentence is shown as it is; a code this page does not know has no words. */
function reasonWords(reason: string): string | null {
  const words = reasons[reason] ?? (reason.includes(" ") ? modeWords(reason) : null);
  // It goes in brackets after the tool’s name, so without its full stop.
  return words?.replace(/\.$/, "") ?? null;
}

/** Tools that do not run, each with its reason: of a quote (`skipped`) or of a finished job (`notApplied`). */
export function skippedLine(skipped: readonly { id: string; reason: string }[], capabilities: Capabilities | undefined): string {
  return skipped.map(({ id, reason }) => {
    const words = reasonWords(reason);
    return words ? `${toolName(id, capabilities)} (${words})` : toolName(id, capabilities);
  }).join(", ");
}

export const simulatedBilling = "Simulated billing";

/** The words beside a credit number while the server says billing is simulated; none while that is not known. */
export function billingNote(capabilities: Pick<Capabilities, "pricing"> | undefined): string | null {
  return capabilities?.pricing?.simulated === true ? simulatedBilling : null;
}

/** The same under a tool’s price; “No charge” is no credit number. */
export function priceNote(creditCost: number, capabilities: Pick<Capabilities, "pricing"> | undefined): string | null {
  return creditCost ? billingNote(capabilities) : null;
}

function creditWords(credits: number, simulated: boolean | undefined): string {
  return simulated ? `${costWords(credits)} · ${simulatedBilling}` : costWords(credits);
}

export function creditsLine(quote: Pick<Quote, "totalCredits" | "simulated" | "enough" | "balance">): string {
  const credits = creditWords(quote.totalCredits, quote.simulated);
  return quote.enough ? credits
    : `${credits} · Not enough credits: you have ${numbers.format(quote.balance)}.`;
}

export function jobCreditsLine(job: Pick<EditingJob, "creditCost" | "billingSimulated">): string {
  return creditWords(job.creditCost, job.billingSimulated);
}

/** The tools an old Cloud Retouch job was sent with, to read only. */
export function oldCloudTools(job: Pick<EditingJob, "params">, specs: readonly CloudToolSpec[]): { name: string; settings: string }[] {
  if (!job.params || !("tools" in job.params)) return [];
  return job.params.tools.map(({ id, strength, ...extras }) => {
    const spec = specs.find((tool) => tool.id === id);
    const words = (text: string) => text.toLowerCase().split("_").map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");
    const label = (key: string) => spec?.extras.find((extra) => extra.key === key)?.label ?? words(key);
    return {
      name: spec?.name ?? words(id),
      settings: [`Strength ${strength}`, ...Object.entries(extras).map(([key, value]) => `${label(key)} ${value}`)].join(" · "),
    };
  });
}

/**
 * What to say when Start was not answered with a job. A refusal (4xx) closes the dialog: its quote is of no more use.
 * Without an answer the dialog stays, and Start sends the same request again.
 */
export function startProblem(error: unknown): { text: string; close: boolean } {
  if (error instanceof ApiError && error.code === "quote_changed") {
    return { text: "The price or the tools changed. Review again.", close: true };
  }
  return {
    text: displayError(error, "The edit couldn’t be started. Try again."),
    close: error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429,
  };
}
