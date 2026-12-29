import { ArrowRight, Images } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { Job, Page, Stats } from "../../shared/contracts";
import { BackLink, Confirmation, DataPanel, EmptyState, Filters, formatDate, Header, LoadState, PageControls, StatusBadge, usePageFilter } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { batchWords, engineName, jobCostWords, jobErrorCode, jobErrorWords, jobStatusFilters, jobStatusLabels, jobsPath } from "./job-words.ts";
import { Reconcile } from "./reconcile.tsx";

export function JobsPage() {
  const { page, status, setStatus } = usePageFilter();
  const result = useEndpoint<Page<Job>>(jobsPath(page, status));
  const stats = useEndpoint<Stats>("/admin/stats/").data;

  return <>
    <Header title="Website editor jobs" description="Photo edits and image processing from the website editor." />
    <DataPanel title="Job activity" actions={<Filters values={jobStatusFilters} labels={jobStatusLabels} value={status} onChange={setStatus} label="Filter jobs by status" />}>
      {!result.data ? <LoadState error={result.error} retry={result.reload} label="Loading jobs…" /> :
        result.data.results.length ? <>
          <div className="table-scroll"><table>
            <thead><tr><th>Operation</th><th>Status</th><th>Engine</th><th>Batch</th><th>Cost</th><th>Submitted</th><th><span className="sr-only">Details</span></th></tr></thead>
            <tbody>{result.data.results.map((job) => <tr key={job.id}>
              <td><Link className="table-link" to={`/jobs/${job.id}`}>{job.operationName}</Link>{job.isSimulated && <span className="table-note">Simulated</span>}</td>
              <td><StatusBadge status={job.status} /></td><td>{engineName(job.engine)}</td>
              <td className={job.batchId ? "mono" : undefined} title={job.batchId ?? undefined}>{batchWords(job.batchId)}</td><td>{jobCostWords(job.creditCost, stats)}</td><td>{formatDate(job.createdAt)}</td>
              <td><Link className="icon-button" to={`/jobs/${job.id}`} aria-label={`View ${job.operationName} job`}><ArrowRight size={17} /></Link></td>
            </tr>)}</tbody>
          </table></div>
          <PageControls data={result.data} />
        </> : <EmptyState title="No jobs match this view">Choose a different status to see other jobs.</EmptyState>
      }
    </DataPanel>
  </>;
}

export function JobDetailPage() {
  const { id } = useParams();
  const result = useEndpoint<Job>(`/admin/jobs/${id}/`);
  const stats = useEndpoint<Stats>("/admin/stats/").data;
  const [preview, setPreview] = useState<"original" | "output" | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [notice, setNotice] = useState("");
  if (!result.data) return <><BackLink to="/jobs">Website editor jobs</BackLink><DataPanel><LoadState error={result.error} retry={result.reload} label="Loading job…" /></DataPanel></>;
  const job = result.data;
  const image = preview && job[preview];

  function showImage(next: "original" | "output") {
    setUnavailable(false);
    setPreview(next);
  }

  return <>
    <BackLink to="/jobs">Website editor jobs</BackLink>
    <Header title={job.operationName} description={job.isSimulated ? "Simulated photo processing job" : "Photo processing job"} actions={<StatusBadge status={job.status} />} />
    {notice && <Confirmation watch={job.status}>{notice}</Confirmation>}
    <Reconcile job={job} onDone={(words) => { setNotice(words); result.reload(); }} onStale={result.reload} />
    <div className="detail-grid detail-grid--preview">
      <DataPanel title="Job details">
        <dl className="detail-list">
          <div><dt>Job ID</dt><dd className="mono">{job.id}</dd></div>
          <div><dt>Customer</dt><dd><Link className="table-link mono" to={`/customers/${job.ownerId}`}>{job.ownerId}</Link></dd></div>
          <div><dt>Engine</dt><dd>{engineName(job.engine)}</dd></div>
          <div><dt>Vendor reference</dt><dd className="mono">{job.providerJobId || "—"}</dd></div>
          <div><dt>Error code</dt><dd><span className="mono">{jobErrorCode(job)}</span>{jobErrorWords(jobErrorCode(job)) && <span className="table-note">{jobErrorWords(jobErrorCode(job))}</span>}</dd></div>
          <div><dt>Batch</dt><dd className="mono">{job.batchId || "—"}</dd></div>
          <div><dt>Credit cost</dt><dd>{jobCostWords(job.creditCost, stats)}</dd></div>
          <div><dt>Submitted</dt><dd>{formatDate(job.createdAt)}</dd></div>
          <div><dt>Started</dt><dd>{formatDate(job.startedAt)}</dd></div>
          <div><dt>Finished</dt><dd>{formatDate(job.finishedAt)}</dd></div>
        </dl>
      </DataPanel>
      <DataPanel title="Private images">
        {preview && image && !unavailable ? <div className="private-image"><img src={image.previewUrl} alt={preview === "original" ? "Source photo" : "Processed photo"} onError={() => setUnavailable(true)} /></div> :
          <div className="private-image private-image--empty"><Images size={28} /><p>{unavailable ? "This image could not be loaded." : "Select an image to preview it."}</p></div>}
        <div className="panel-actions">
          <button className="button button--secondary" type="button" onClick={() => showImage("original")}>View original</button>
          {job.output && <button className="button button--secondary" type="button" onClick={() => showImage("output")}>View result</button>}
        </div>
      </DataPanel>
    </div>
  </>;
}
