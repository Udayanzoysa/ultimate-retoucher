import { CircleCheck, CircleHelp, CircleX, Clock3, LoaderCircle, OctagonX } from "lucide-react";
import type { JobStatus } from "./api";
import { statusLabel } from "./status-words";
import styles from "./studio.module.css";

const icons: Record<JobStatus, typeof Clock3> = {
  queued: Clock3,
  processing: LoaderCircle,
  completed: CircleCheck,
  failed: CircleX,
  cancelled: OctagonX,
  needs_review: Clock3,
};

export function JobStatusBadge({ status }: { status: JobStatus }) {
  const Icon = icons[status] ?? CircleHelp;
  return <span className={styles.badge} data-status={status}><Icon size={13} aria-hidden="true" />{statusLabel(status)}</span>;
}
