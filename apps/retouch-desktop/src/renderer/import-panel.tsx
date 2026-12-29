import type { ImportFile, ImportReport } from "../shared/contract.ts";
import type { Act } from "./app.tsx";
import { importCounts, importHeadline, importNotice, NO_PHOTOS_LINE, openSessionLabel, orderedFiles } from "./import-summary.ts";

const { retouch } = window;

const WORDS = { reading: "Reading…", ready: "Ready", already: "Already in this session" } as const;

function stateWord(file: ImportFile) {
  if (file.state === "cant-open" || file.state === "not-supported") return <span className="problem">{file.message}</span>;
  return <span className="muted">{WORDS[file.state]}</span>;
}

function Tile({ label, count, note }: { label: string; count: number; note?: string }) {
  return (
    <div className="import-tile">
      <dt>{label}</dt>
      <dd>{count}</dd>
      {note && <dd className="muted import-tile-note">{note}</dd>}
    </div>
  );
}

/** The Import screen's "Last import" panel: what the last import came to, file by file. */
export function ImportPanel({ report, act }: { report: ImportReport; act: Act }) {
  const { files } = report;
  const counts = importCounts(files);
  if (files.length === 0) {
    return (
      <section className="import-panel" aria-label="Last import">
        <h2>{importHeadline(files)}</h2>
        <p className="muted">{NO_PHOTOS_LINE}</p>
        <div className="import-actions">
          <button type="button" className="button button-quiet" onClick={() => void act(retouch.dismissImport())}>Dismiss</button>
        </div>
      </section>
    );
  }
  return (
    <section className="import-panel" aria-label="Last import">
      <h2>Last import · {files.length === 1 ? "1 file" : `${files.length} files`}</h2>
      <dl className="import-tiles">
        {counts.added > 0 && <Tile label="Added" count={counts.added} note={counts.reading > 0 ? `${counts.reading} still reading` : undefined} />}
        {counts.cantOpen > 0 && <Tile label="Can’t open" count={counts.cantOpen} />}
        {counts.notSupported > 0 && <Tile label="Not supported" count={counts.notSupported} />}
        {counts.already > 0 && <Tile label="Already in this session" count={counts.already} />}
      </dl>
      <ul className="import-files">
        {orderedFiles(files).map((file, i) => (
          <li key={i} className="import-file" data-state={file.state}>
            <span className="import-file-name" title={file.name}>{file.name}</span>
            {stateWord(file)}
          </li>
        ))}
      </ul>
      <div className="import-actions">
        {report.sessionId !== null && (
          <button type="button" className="button button-primary" onClick={() => void act(retouch.openSession(report.sessionId as string))}>
            {openSessionLabel(files)}
          </button>
        )}
        <button type="button" className="button button-quiet" onClick={() => void act(retouch.dismissImport())}>Dismiss</button>
      </div>
    </section>
  );
}

/** The banner in a session, right after an import into it that has something to report: each file that did not come in. */
export function ImportBanner({ report, act }: { report: ImportReport; act: Act }) {
  const notice = importNotice(report.files);
  if (!notice) return null;
  const { headline, line, problems } = notice;
  return (
    <section className="banner banner-notice" aria-label={headline}>
      <div className="banner-text">
        <h2>{headline}</h2>
        {line && <p>{line}</p>}
        {problems.length > 0 && (
          <ul>
            {problems.map((file, i) => <li key={i} className="banner-file" title={`${file.name} — ${file.message}`}><span className="banner-file-name">{file.name}</span> — <span>{file.message}</span></li>)}
          </ul>
        )}
      </div>
      <button type="button" className="button button-quiet" onClick={() => void act(retouch.dismissImport())}>Dismiss</button>
    </section>
  );
}
