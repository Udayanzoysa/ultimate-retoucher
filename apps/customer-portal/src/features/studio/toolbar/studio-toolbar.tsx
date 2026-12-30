"use client";

import { ArrowDownToLine, ChevronsLeftRight, Columns2, Image as ImageIcon, Sparkles, SquareSplitHorizontal } from "lucide-react";
import { useId } from "react";
import type { JobStatus } from "../api";
import type { CompareMode } from "../compare-canvas";
import { JobStatusBadge } from "../job-status";
import { Tip } from "../rail/tip";
import tips from "../rail/tips.module.css";
import { useRoving } from "../rail/use-roving";
import styles from "../studio.module.css";
import { downloadWords, viewWords, type ViewKey } from "./toolbar-words";
import t from "./toolbar.module.css";

/** The views of a finished edit. Compare starts with the divider. */
const views = [
  { key: "original", mode: "original", Icon: ImageIcon },
  { key: "result", mode: "result", Icon: Sparkles },
  { key: "compare", mode: "slider", Icon: SquareSplitHorizontal },
] as const;

/** The two layouts of Compare. */
const layouts = [
  { key: "slider", Icon: ChevronsLeftRight },
  { key: "side", Icon: Columns2 },
] as const;

/** The view button that is pressed for what the stage shows. */
function pressedView(mode: CompareMode) {
  return mode === "slider" || mode === "side" ? "compare" : mode;
}

/**
 * The strip above the photo: what the stage shows, the view of a finished edit, how that edit was processed, and its
 * download. It is told about the version on screen only, never about the choices for the next edit.
 */
export function StudioToolbar({ label, busy = false, tag, slotRef, view, job, download }: {
  /** What the stage shows ("Result", "Live preview", "Developing…"). */
  label: string;
  /** The label is news ("Developing…"): it stays in view in a narrow bar. */
  busy?: boolean;
  /** "Neutral" for a Camera RAW development made without a camera profile. */
  tag?: string;
  /** Where the live preview puts its own tools. The element is always there. */
  slotRef: (element: HTMLDivElement | null) => void;
  /** null when there is nothing to compare: the view buttons are then not shown. */
  view: { mode: CompareMode; cameraJpeg: boolean; onChange: (mode: CompareMode) => void } | null;
  /** The version on screen: how it was really processed, and its status. null when no version is shown. */
  job: { mode: string; status: JobStatus } | null;
  download: { href: string } | { blocked: string };
}) {
  const id = useId();
  const tipId = (key: ViewKey | "download") => `${id}-${key}`;
  const words = viewWords(Boolean(view?.cameraJpeg));
  const pressed = view && pressedView(view.mode);
  const comparing = pressed === "compare";
  const keys: ViewKey[] = view ? [...views, ...(comparing ? layouts : [])].map(({ key }) => key) : [];
  const { stop, onKeyDown, onFocus } = useRoving(keys, pressed, "horizontal");
  const ready = "href" in download;

  return (
    <div className={`${t.bar} ${tips.anchor}`}>
      <span className={t.label} data-busy={busy || undefined}>{label}</span>
      <div ref={slotRef} className={t.slot} />
      {view && (
        <div role="toolbar" aria-label="View" className={t.views} data-camera={view.cameraJpeg || undefined} onKeyDown={onKeyDown} onFocus={onFocus}>
          <div className={t.group}>
            {views.map(({ key, mode, Icon }) => (
              <Tip key={key} text={words[key].tip} place="below" id={tipId(key)}>
                <button type="button" data-roving={key} tabIndex={key === stop ? 0 : -1} aria-pressed={key === pressed} aria-describedby={tipId(key)}
                  onClick={() => { if (key !== pressed) view.onChange(mode); }}>
                  <Icon size={16} aria-hidden="true" /><span className={t.word}>{words[key].name}</span>
                </button>
              </Tip>
            ))}
          </div>
          {comparing && (
            <div className={t.group} role="group" aria-label="Compare layout">
              {layouts.map(({ key, Icon }) => (
                <Tip key={key} text={words[key].tip} place="belowEnd" id={tipId(key)}>
                  <button type="button" data-roving={key} tabIndex={key === stop ? 0 : -1} aria-pressed={key === view.mode} aria-label={words[key].name}
                    aria-describedby={tipId(key)} onClick={() => view.onChange(key)}>
                    <Icon size={16} aria-hidden="true" />
                  </button>
                </Tip>
              ))}
            </div>
          )}
        </div>
      )}
      <div className={t.end}>
        {tag && <span className={styles.modeTag}>{tag}</span>}
        {job && (
          <>
            <span className={styles.modeTag} title="How this edit was processed"><span className={styles.srOnly}>Processed with </span>{job.mode}</span>
            <JobStatusBadge status={job.status} />
          </>
        )}
        {/* One link in both states: the focus stays on it when the result arrives. */}
        <Tip text={ready ? downloadWords.name : download.blocked} place="belowEnd" id={ready ? undefined : tipId("download")}>
          <a className={ready ? `${styles.primaryButton} ${styles.smallButton} ${t.download}`
            : `${styles.secondaryButton} ${styles.smallButton} ${t.download} ${t.blocked}`} aria-label={downloadWords.name}
            {...(ready ? { href: download.href, download: true }
              : { role: "link", "aria-disabled": true, tabIndex: 0, "aria-describedby": tipId("download") })}>
            <ArrowDownToLine size={16} aria-hidden="true" /><span className={t.word}>{downloadWords.text}</span>
          </a>
        </Tip>
      </div>
    </div>
  );
}
