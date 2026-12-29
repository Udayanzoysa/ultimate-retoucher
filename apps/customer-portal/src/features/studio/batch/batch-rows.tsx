"use client";

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { memo, useEffect, useRef, useState } from "react";
import { dayTimeLabel } from "@/components/dates";
import { studioJobPath } from "../api";
import { Select } from "../controls/choice-controls";
import { jobProblem } from "../failures";
import { JobStatusBadge } from "../job-status";
import { jobStatuses, statusLabel } from "../status-words";
import styles from "../studio.module.css";
import { batchKeys, getBatchRows, rowsPerPage, type BatchRow, type RowFilter } from "./batch-api";
import b from "./batch.module.css";
import { firstPageIsOld } from "./batch-poll";
import { Pager } from "./pager";

const filters: { value: RowFilter; label: string }[] = [
  { value: "all", label: "All photos" },
  ...jobStatuses.map((value) => ({ value, label: statusLabel(value) })),
];

function Row({ row }: { row: BatchRow }) {
  const ended = row.status !== "queued" && row.status !== "processing";
  return (
    <tr>
      <td className={b.photoName}>
        {row.name || "Untitled photo"}
        {row.status === "failed" && <small>{jobProblem(row)}</small>}
      </td>
      <td><JobStatusBadge status={row.status} /></td>
      <td>{row.finishedAt && <time dateTime={row.finishedAt}>{dayTimeLabel(row.finishedAt)}</time>}</td>
      <td>{ended && <Link href={studioJobPath(row.id)} aria-label={`Open ${row.name || "photo"}`}>Open <ArrowUpRight size={14} aria-hidden="true" /></Link>}</td>
    </tr>
  );
}

/**
 * The batch's photos, a page at a time, filtered by the server. `counts` changes with the summary's counts: the first
 * page is then read again, once the read before has ended; other pages stay still. Drawn again only when these change.
 */
export const BatchRows = memo(function BatchRows({ batchId, counts }: { batchId: string; counts: string }) {
  const client = useQueryClient();
  const [filter, setFilter] = useState<RowFilter>("all");
  const [page, setPage] = useState(1);
  const asked = useRef("");
  const rows = useQuery({
    queryKey: batchKeys.rows(batchId, filter, page),
    queryFn: async ({ signal }) => ({ ...await getBatchRows(batchId, filter, page, signal), readAt: counts }),
    placeholderData: keepPreviousData,
  });
  const busy = rows.isFetching || rows.isPlaceholderData;
  const readAt = rows.data?.readAt;

  useEffect(() => {
    if (!firstPageIsOld({ page, busy, readAt, counts, asked: asked.current, filter })) return;
    asked.current = `${filter}:${counts}`;
    void client.invalidateQueries({ queryKey: batchKeys.rows(batchId, filter, 1) });
  }, [batchId, busy, client, counts, filter, page, readAt]);

  return (
    <section className={b.rows} aria-label="Photos in this batch">
      <div className={b.rowsHead}>
        <h2>Photos</h2>
        <Select label="Show" value={filter} options={filters} onChange={(value) => {
          setFilter(value as RowFilter);
          setPage(1);
        }} />
      </div>
      {rows.data ? <>
        {rows.data.results.length ? <div className={b.tableWrap}>
          <table className={b.table}>
            <thead><tr><th scope="col">Photo</th><th scope="col">Status</th><th scope="col">Ended</th><th scope="col">Result</th></tr></thead>
            <tbody>{rows.data.results.map((row) => <Row key={row.id} row={row} />)}</tbody>
          </table>
        </div> : <p className={styles.toolMessage}>{filter === "all" ? "No photos in this batch yet." : "No photos with this status."}</p>}
        <Pager label="Batch photos pages" page={page} pages={Math.ceil(rows.data.count / rowsPerPage)} onChange={setPage} />
      </> : rows.isPending && <p role="status" className={styles.toolMessage}>Loading photos…</p>}
      {rows.isError && <p role="alert" className={styles.toolMessage}>
        Photos couldn’t load. <button type="button" onClick={() => void rows.refetch()}>Retry</button>
      </p>}
    </section>
  );
});
