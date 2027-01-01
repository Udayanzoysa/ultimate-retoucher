"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowDownToLine, ArrowUpRight, ChevronLeft, ChevronRight, ImageOff, Images, LayoutGrid, List, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { getUnbatchedJobs, jobName, processingLabel, studioJobPath, studioQueries, type EditingJob, type JobStatus } from "../studio/api";
import { JobStatusBadge } from "../studio/job-status";
import { isReplaced, replacedWords } from "../studio/replaced";
import { jobStatuses, statusLabel } from "../studio/status-words";
import styles from "./history.module.css";

const dateFormat = new Intl.DateTimeFormat("en-LK", { dateStyle: "medium", timeZone: "Asia/Colombo" });

function thumbnail(job: EditingJob) {
  if (isReplaced(job)) return <span className={styles.replaced}><ImageOff size={20} aria-hidden="true" /></span>;
  return (
    // Same-origin protected media uses the current user's session.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={(job.output ?? job.original).previewUrl} alt="" loading="lazy" />
  );
}

export function History() {
  const [view, setView] = useState<"table" | "grid">("table");
  const [status, setStatus] = useState<"all" | JobStatus>("all");
  const [page, setPage] = useState(1);
  const history = useQuery({
    queryKey: [...studioQueries.jobs, "unbatched", page],
    queryFn: ({ signal }) => getUnbatchedJobs(page, signal),
  });
  const rows = history.data?.results.filter((job) => status === "all" || job.status === status) ?? [];

  return (
    <section className={styles.history} aria-labelledby="history-title">
      <div className={styles.heading}>
        <div><p>Photo studio</p><h1 id="history-title">Edit history</h1><p className={styles.subtitle}>Find an earlier edit, compare versions or download a result.</p></div>
        <Link href="/workspace/new" className={styles.primary}><Plus size={17} aria-hidden="true" /> New job</Link>
      </div>
      <div className={styles.controls}>
        <label className={styles.filter}>Status
          <select value={status} onChange={(event) => setStatus(event.target.value as "all" | JobStatus)}>
            <option value="all">All edits</option>
            {jobStatuses.map((state) => <option key={state} value={state}>{statusLabel(state)}</option>)}
          </select>
        </label>
        <div className={styles.views} aria-label="History view">
          <button type="button" aria-pressed={view === "table"} aria-label="List view" onClick={() => setView("table")}><List size={17} /></button>
          <button type="button" aria-pressed={view === "grid"} aria-label="Grid view" onClick={() => setView("grid")}><LayoutGrid size={17} /></button>
        </div>
      </div>
      {history.isPending ? (
        <div className={styles.loading} role="status" aria-label="Loading edit history"><span /><span /><span /></div>
      ) : history.isError ? (
        <div className={styles.empty} role="alert"><h2>Couldn’t load your edits</h2><button type="button" className={styles.secondary} onClick={() => void history.refetch()}>Retry</button></div>
      ) : !rows.length ? (
        <div className={styles.empty}>
          <span className={styles.emptyIcon}><Images size={24} aria-hidden="true" /></span>
          <h2>{status === "all" ? "No single-photo edits yet" : "No matching edits on this page"}</h2>
          {status === "all" && <p><Link className={styles.batches} href="/workspace/batch">Photos of your batches are on the Batches page.</Link></p>}
          {status === "all"
            ? <Link href="/workspace/new" className={styles.primary}><Plus size={16} /> Start an edit</Link>
            : <button type="button" className={styles.secondary} onClick={() => setStatus("all")}>Clear filter</button>}
        </div>
      ) : view === "grid" ? (
        <div className={styles.grid}>
          {rows.map((job) => (
            <article className={styles.card} key={job.id}>
              <Link href={studioJobPath(job.id)} className={styles.cardImage} aria-label={`Open ${jobName(job)}`}>{thumbnail(job)}</Link>
              <div className={styles.cardContent}>
                <JobStatusBadge status={job.status} />
                <h2>{jobName(job)}</h2>
                <p>{processingLabel(job)} · {dateFormat.format(new Date(job.createdAt))}</p>
                {isReplaced(job) && <p>{replacedWords}</p>}
                <Link className={styles.jobLink} href={studioJobPath(job.id)}>Open in Studio <ArrowUpRight size={14} aria-hidden="true" /></Link>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th scope="col">Photo &amp; edit</th><th scope="col">Status</th><th scope="col">Date</th><th scope="col">Actions</th></tr></thead>
            <tbody>
              {rows.map((job) => (
                <tr key={job.id}>
                  <td><div className={styles.photoCell}><span className={styles.thumbnail}>{thumbnail(job)}</span><div><strong>{jobName(job)}</strong><span>{job.original.displayName || "Uploaded photo"} · {processingLabel(job)}</span>{isReplaced(job) && <small>{replacedWords}</small>}</div></div></td>
                  <td><JobStatusBadge status={job.status} /></td>
                  <td><time dateTime={job.createdAt}>{dateFormat.format(new Date(job.createdAt))}</time></td>
                  <td><div className={styles.rowActions}>
                    <Link className={styles.jobLink} href={studioJobPath(job.id)} aria-label={`Open ${jobName(job)} in Studio`}>Open <ArrowUpRight size={14} aria-hidden="true" /></Link>
                    {job.output?.downloadUrl && !isReplaced(job) && <a className={styles.jobLink} href={job.output.downloadUrl} download aria-label={`Download ${jobName(job)} result`}><ArrowDownToLine size={16} aria-hidden="true" /></a>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!!history.data && history.data.count > 0 && (
        <nav className={styles.pagination} aria-label="History pages">
          <button type="button" className={styles.secondary} disabled={!history.data.previous} onClick={() => setPage(page - 1)}><ChevronLeft size={16} aria-hidden="true" /> Previous</button>
          <span>Page {page}</span>
          <button type="button" className={styles.secondary} disabled={!history.data.next} onClick={() => setPage(page + 1)}>Next <ChevronRight size={16} aria-hidden="true" /></button>
        </nav>
      )}
    </section>
  );
}
