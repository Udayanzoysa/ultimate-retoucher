"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { creditSummaryKey, studioQueries, type EditingJob } from "../api";
import { isAwaited } from "../controls/awaited";
import { displayError } from "../display-error";
import { capabilitiesKey } from "../engine/capabilities";
import type { Selection } from "./draft";
import { createQuote, submitSelection, type Quote } from "./selection-api";
import { startProblem } from "./selection-words";
import { startJob } from "./start-job";
import { submitStorage } from "./submit-key";

/** What the customer is asked to confirm, kept as it was priced. */
type Review = { operationId: string; imageId: string; selection: Selection; baseJobId?: string; quote: Quote };

/** One photo's Retouch: a quote for the ticks, the customer's yes, and one job. */
export function usePhotoRetouch({ pageJobId, onStarted }: {
  /** The job of this page: starting it again while it is open answers with it, and there is no page to move to. */
  pageJobId?: string;
  onStarted: (job: EditingJob) => void;
}) {
  const client = useQueryClient();
  const [review, setReview] = useState<Review | null>(null);
  const [problem, setProblem] = useState("");

  const priceKey = ["price", useId()];
  const pricing = useMutation({
    mutationKey: priceKey,
    mutationFn: async (request: Omit<Review, "quote">): Promise<Review> => ({ ...request, quote: await createQuote(request.selection, 1) }),
    onError: () => void client.invalidateQueries({ queryKey: capabilitiesKey }),
  });
  const start = useMutation({
    mutationFn: ({ quote, ...request }: Review) => startJob(submitStorage, { ...request, quoteId: quote.id }, submitSelection),
    onSuccess: (job) => client.setQueryData(studioQueries.job(job.id), job),
    onError: () => void client.invalidateQueries({ queryKey: capabilitiesKey }),
    // After an error too: the job may have been made and only its answer lost.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: creditSummaryKey });
      void client.invalidateQueries({ queryKey: studioQueries.jobs });
    },
  });
  // Until the new job's page opens, nothing else can start here.
  const busy = pricing.isPending || start.isPending || start.isSuccess;

  return {
    quote: review?.quote ?? null,
    problem,
    pricing: pricing.isPending,
    starting: start.isPending,
    busy,
    clearProblem: () => setProblem(""),
    /** Asks for the price, then for the customer's yes. */
    ask(request: Omit<Review, "quote">) {
      if (busy || isAwaited(client, priceKey)) return;
      setProblem("");
      pricing.mutate(request, {
        onSuccess: setReview,
        onError: (error) => setProblem(displayError(error, "The price couldn’t be checked. Try again.")),
      });
    },
    confirm() {
      if (!review?.quote.enough || busy) return;
      setProblem("");
      start.mutate(review, {
        onSuccess: (job) => {
          setReview(null);
          if (job.id === pageJobId) start.reset();
          onStarted(job);
        },
        onError: (error) => {
          const { text, close } = startProblem(error);
          setProblem(text);
          if (close) setReview(null);
        },
      });
    },
    back: () => setReview(null),
  };
}
