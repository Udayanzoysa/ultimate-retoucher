"use client";

import { LoaderCircle } from "lucide-react";
import type { CloudToolSpec, EditingJob } from "../api";
import type { Capabilities } from "../engine/capabilities";
import { releasedWords } from "../failures";
import styles from "../studio.module.css";
import s from "./selection.module.css";
import { jobCreditsLine, jobMode, oldCloudTools, simulatedBilling, skippedLine, toolsLine } from "./selection-words";

/**
 * How the job on screen stands and how it was really processed: a selection job, or an older job of several tools to read
 * only. Its mode is said once, beside its status above the photo; what is chosen for the next edit is a separate control
 * below this.
 */
export function SelectionResult({ job, capabilities, cloudSpecs, problem }: {
  job: EditingJob;
  capabilities: Capabilities | undefined;
  /** Names for an old Cloud Retouch job’s tools. */
  cloudSpecs: readonly CloudToolSpec[];
  /** Why a failed or cancelled job ended. */
  problem: string;
}) {
  const mode = jobMode(job);
  const { applied = [], notApplied = [], adjustment } = job.resultDetails ?? {};
  const ended = job.status === "failed" || job.status === "cancelled";
  const running = job.status === "queued" || job.status === "processing";
  const line = job.status === "queued" ? "Your edit is queued."
    : job.status === "processing" ? "Processing your photo…"
    : job.status === "needs_review" ? `${mode} processing did not confirm this photo. Your credits are held until support settles it; you are not charged twice.`
    : ended ? `${problem}${releasedWords(job)}` : null;
  return (
    <div className={s.result} role="group" aria-label="This edit">
      <p className={s.resultHead}>This edit</p>
      {/* One element from start to end: a screen reader is told how the job ended because this line changes. */}
      {line && <p className={running ? styles.pending : styles.warning} role="status">{running && <LoaderCircle size={16} aria-hidden="true" />}{line}</p>}
      {applied.length > 0 && <p>Applied: {toolsLine(applied, capabilities)}</p>}
      {notApplied.length > 0 && <p>Not applied: {skippedLine(notApplied, capabilities)}</p>}
      {oldCloudTools(job, cloudSpecs).map((tool) => <p key={tool.name}>{tool.name}: {tool.settings}</p>)}
      {adjustment && <p>{adjustment}</p>}
      {ended ? job.billingSimulated && <p>{simulatedBilling}</p> : <p>{jobCreditsLine(job)}</p>}
    </div>
  );
}
