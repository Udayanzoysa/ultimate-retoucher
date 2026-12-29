"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { dayTimeLabel } from "@/components/dates";
import { capabilitiesKey, engineInfo, getCapabilities } from "../engine/capabilities";
import { shownEngine } from "../selection/selection-words";
import styles from "../studio.module.css";
import { batchesPerPage, batchKeys, getBatches } from "./batch-api";
import b from "./batch.module.css";
import { BatchHeader } from "./batch-parts";
import { slowestPollMs } from "./batch-poll";
import { batchState, countsLine, isWorking } from "./batch-words";
import { Pager } from "./pager";

export function BatchList() {
  const [page, setPage] = useState(1);
  const capabilities = useQuery({ queryKey: capabilitiesKey, queryFn: ({ signal }) => getCapabilities(signal) });
  const batches = useQuery({
    queryKey: batchKeys.list(page),
    queryFn: ({ signal }) => getBatches(page, signal),
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) => state.data?.results.some((batch) => isWorking(batch) && !batch.paused) ? slowestPollMs : false,
  });

  return (
    <section className={styles.studio} aria-labelledby="batch-title">
      <BatchHeader title="Batches" back={{ href: "/workspace", label: "All jobs" }}>
        <Link href="/workspace/batch/new" className={styles.primaryButton}><Plus size={17} aria-hidden="true" />New batch</Link>
      </BatchHeader>
      <div className={b.body}>
        {batches.data ? batches.data.results.length ? <ul className={b.list}>
          {batches.data.results.map((batch) => (
            <li key={batch.id}>
              <Link href={`/workspace/batch/${encodeURIComponent(batch.id)}`}>
                <strong>{batch.name}</strong>
                <span>{countsLine(batch.counts)}</span>
                <small>{batchState(batch, false)} · {shownEngine(batch.engine, engineInfo(capabilities.data, batch.engine).simulated)} · <time dateTime={batch.createdAt}>{dayTimeLabel(batch.createdAt)}</time></small>
              </Link>
            </li>
          ))}
        </ul> : <p className={styles.toolMessage}>No batches yet. Start one to retouch many photos with the same tools.</p>
          : batches.isPending && <p role="status" className={styles.toolMessage}>Loading batches…</p>}
        {batches.isError && <p role="alert" className={styles.toolMessage}>Batches couldn’t load. <button type="button" onClick={() => void batches.refetch()}>Retry</button></p>}
        {batches.data && <Pager label="Batches pages" page={page} pages={Math.ceil(batches.data.count / batchesPerPage)} onChange={setPage} />}
      </div>
    </section>
  );
}
