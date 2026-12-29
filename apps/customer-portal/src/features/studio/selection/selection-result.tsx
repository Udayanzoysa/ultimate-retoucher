"use client";

import { LoaderCircle } from "lucide-react";
import type { CloudToolSpec, EditingJob } from "../api";
import type { Capabilities } from "../engine/capabilities";
import { releasedWords } from "../failures";
import styles from "../studio.module.css";
import s from "./selection.module.css";
import { jobCreditsLine, oldCloudTools, shownEngine, simulatedBilling, skippedLine, toolsLine } from "./selection-words";

/** How a job of several tools stands: a selection job, or an old Cloud Retouch job with its tools to read only. */
export function SelectionResult({ job, capabilities, cloudSpecs, problem }: {
  job: EditingJob;
  capabilities: Capabilities | undefined;
  /** Names for an old Cloud Retouch job’s tools. */
  cloudSpecs: readonly CloudToolSpec[];
  /** Why a failed or cancelled job ended. */
  problem: string;
}) {
  const engine = shownEngine(job.engine ?? job.processingProvider ?? "local", job.isSimulated);
  const { applied = [], notApplied = [], adjustment } = job.resultDetails ?? {};
  const ended = job.status === "failed" || job.status === "cancelled";
  return (
    <div className={s.result}>
      {job.status === "queued" && <p className={styles.pending} role="status"><LoaderCircle size={16} aria-hidden="true" />Your edit is queued for {engine}.</p>}
      {job.status === "processing" && <p className={styles.pending} role="status"><LoaderCircle size={16} aria-hidden="true" />Processing with {engine}…</p>}
      {job.status === "needs_review" && <p className={styles.warning} role="status">{engine} did not confirm this photo. Your credits are held until support settles it; you are not charged twice.</p>}
      {ended && <p className={styles.warning} role="status">{problem}{releasedWords(job)}</p>}
      {job.status === "completed" && <p>Processed by {engine}</p>}
      {applied.length > 0 && <p>Applied: {toolsLine(applied, capabilities)}</p>}
      {notApplied.length > 0 && <p>Not applied: {skippedLine(notApplied, capabilities)}</p>}
      {oldCloudTools(job, cloudSpecs).map((tool) => <p key={tool.name}>{tool.name}: {tool.settings}</p>)}
      {adjustment && <p>{adjustment}</p>}
      {ended ? job.billingSimulated && <p>{simulatedBilling}</p> : <p>{jobCreditsLine(job)}</p>}
    </div>
  );
}
