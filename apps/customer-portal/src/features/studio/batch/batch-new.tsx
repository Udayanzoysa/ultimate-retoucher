"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import { isAwaited } from "../controls/awaited";
import { displayError } from "../display-error";
import { capabilitiesKey, getCapabilities } from "../engine/capabilities";
import p from "../panel/panel.module.css";
import { StudioPanel } from "../panel/studio-panel";
import { railKey, railTools, shownTool } from "../rail/rail-state";
import { ToolRail } from "../rail/tool-rail";
import { emptyDraft, type Draft, type Selection } from "../selection/draft";
import { QuoteDialog } from "../selection/quote-dialog";
import { createQuote, type Quote } from "../selection/selection-api";
import { SelectionSection, ToolClose } from "../selection/selection-section";
import { startProblem } from "../selection/selection-words";
import styles from "../studio.module.css";
import { batchKeys, createBatch } from "./batch-api";
import b from "./batch.module.css";
import { BatchHeader, PhotoNotes, PhotosDrop } from "./batch-parts";
import { defaultBatchName, pickedLine } from "./batch-words";
import { batchStorage, startWork } from "./batch-work";
import { checkFiles, joinFiles } from "./file-check";

/** What the customer is asked to confirm, kept as it was priced. */
type Review = { name: string; files: File[]; selection: Selection; quote: Quote };

export function BatchNew() {
  const client = useQueryClient();
  const router = useRouter();
  const nameId = useId();
  const panelId = useId();
  const railId = useId();
  const [name, setName] = useState(() => defaultBatchName(new Date()));
  const [picked, setPicked] = useState<File[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  // The rail tool whose settings the panel shows.
  const [openTool, setOpenTool] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [problem, setProblem] = useState("");
  const capabilities = useQuery({ queryKey: capabilitiesKey, queryFn: ({ signal }) => getCapabilities(signal) });
  const limit = capabilities.data?.limits.batchPhotos ?? Infinity;

  const { files, bytes, refused } = useMemo(() => {
    const check = checkFiles(picked, limit);
    const taken = check.ok.map((index) => picked[index]);
    return {
      files: taken,
      bytes: taken.reduce((sum, file) => sum + file.size, 0),
      refused: check.refused.map(({ index, reason }) => ({ name: picked[index].name, message: reason })),
    };
  }, [picked, limit]);

  const priceKey = ["price", useId()];
  const pricing = useMutation({
    mutationKey: priceKey,
    mutationFn: async (request: Omit<Review, "quote">): Promise<Review> => ({
      ...request, quote: await createQuote(request.selection, request.files.length),
    }),
    onError: () => void client.invalidateQueries({ queryKey: capabilitiesKey }),
  });
  const start = useMutation({
    mutationFn: async ({ name, files, selection, quote }: Review) => {
      const batch = await createBatch({ name, quoteId: quote.id, selection });
      // Here, not after: the files must be with their batch even when this page is left before the answer.
      startWork(batchStorage, batch.id, files);
      return batch;
    },
    onSuccess: (batch) => {
      client.setQueryData(batchKeys.summary(batch.id), batch);
      void client.invalidateQueries({ queryKey: batchKeys.lists });
    },
    onError: () => void client.invalidateQueries({ queryKey: capabilitiesKey }),
  });
  // Until the batch's page opens, nothing else can start here.
  const busy = pricing.isPending || start.isPending || start.isSuccess;

  function ask(selection: Selection) {
    if (busy || !files.length || isAwaited(client, priceKey)) return;
    setProblem("");
    pricing.mutate({ name: name.trim(), files, selection }, {
      onSuccess: setReview,
      onError: (error) => setProblem(displayError(error, "The price couldn’t be checked. Try again.")),
    });
  }

  function confirm() {
    if (!review?.quote.enough || busy) return;
    setProblem("");
    start.mutate(review, {
      onSuccess: (batch) => router.replace(`/workspace/batch/${encodeURIComponent(batch.id)}`),
      onError: (error) => {
        const { text, close } = startProblem(error);
        setProblem(text);
        if (close) setReview(null);
      },
    });
  }

  const blocked = !files.length ? "Pick photos to start." : !name.trim() ? "Give the batch a name." : undefined;
  const shownDraft = capabilities.data ? draft ?? emptyDraft(capabilities.data) : null;
  const tools = capabilities.data && shownDraft ? railTools(capabilities.data, shownDraft, "batch") : [];
  const openId = shownTool(openTool, tools);
  const openName = tools.find((tool) => tool.id === openId)?.name;

  /** The close button goes away with its tool’s settings, so the focus moves to that tool’s rail button first. */
  function closeOpenTool() {
    document.getElementById(railId)?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
    setOpenTool(null);
  }

  return (
    <section className={styles.studio} aria-labelledby="batch-title">
      <BatchHeader title="New batch" back={{ href: "/workspace/batch", label: "All batches" }} />
      <div className={styles.workspaceGrid}>
        <div className={`${styles.center} ${b.new}`}>
          <div className={b.field}>
            <label htmlFor={nameId}>Batch name</label>
            <input id={nameId} value={name} maxLength={80} disabled={busy} onChange={(event) => setName(event.currentTarget.value)} />
          </div>
          <PhotosDrop label={picked.length ? "Add more photos" : "Browse photos"} disabled={busy}
            onPick={(added) => setPicked((known) => joinFiles(known, added))} />
          {picked.length > 0 && <div className={b.picked}>
            <p role="status"><strong>{pickedLine(files.length, bytes)}</strong></p>
            <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`} disabled={busy}
              onClick={() => setPicked([])}>Remove all</button>
          </div>}
          <PhotoNotes title="Not part of this batch" photos={refused} />
        </div>
        <ToolRail id={railId} entries={tools.map((tool) => ({ pick: { kind: "tool", id: tool.id }, name: tool.name, on: tool.on }))}
          active={openId ? railKey({ kind: "tool", id: openId }) : null} controls={panelId}
          onPick={(pick) => setOpenTool(pick.id === openId ? null : pick.id)} />
        <StudioPanel id={panelId} label="Retouch" title={openName ?? "Retouch"}
          titleEnd={openName ? <ToolClose name={openName} onClose={closeOpenTool} /> : undefined}>
          <div className={p.view}>
            <SelectionSection mode="batch" capabilities={capabilities.data} failed={capabilities.isError}
              onRetry={() => void capabilities.refetch()}
              draft={shownDraft} disabled={busy} openTool={openTool} onOpenTool={setOpenTool}
              onChange={(next) => {
                setDraft(next);
                setProblem("");
              }}
              {...(blocked ? { blocked } : {})} pricing={pricing.isPending} {...(problem && !review ? { problem } : {})} onReview={ask} />
          </div>
        </StudioPanel>
      </div>
      <QuoteDialog mode="batch" quote={review?.quote ?? null} capabilities={capabilities.data} starting={start.isPending || start.isSuccess}
        {...(problem ? { problem } : {})} onStart={confirm} onBack={() => setReview(null)} />
    </section>
  );
}
