import { useId, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { NO_SESSION_MENU, type AppState, type SessionSummary } from "../shared/contract.ts";
import { photoCount, type Act } from "./app.tsx";
import { ENGINE_WORDS } from "./engine-words.ts";
import { ExportQueue } from "./export-queue.tsx";
import { AccountPanel, AccountStatus } from "./account-panel.tsx";
import { ImportPanel } from "./import-panel.tsx";
import { useMenu } from "./menu-commands.ts";

const { retouch } = window;

/** The longest session or template name the main process takes. */
export const LONGEST_NAME = 60;

/**
 * Drag and drop of files from the desktop. Paths come from the preload (`pathsFor`). Other drags, and drops while a
 * dialog is open, are ignored.
 */
export function useFileDrop(onPaths: (paths: string[]) => void) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const carriesFiles = (event: DragEvent) =>
    event.dataTransfer.types.includes("Files") && document.querySelector("dialog[open]") === null;
  return {
    over,
    handlers: {
      onDragEnter(event: DragEvent) {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        depth.current += 1;
        setOver(true);
      },
      onDragOver(event: DragEvent) {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      },
      onDragLeave(event: DragEvent) {
        if (!carriesFiles(event)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      },
      onDrop(event: DragEvent) {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        depth.current = 0;
        setOver(false);
        const paths = retouch.pathsFor([...event.dataTransfer.files]);
        if (paths.length > 0) onPaths(paths);
      },
    },
  };
}

/** A name being edited in place: Enter or leaving the field saves, Escape keeps the old name. */
export function NameField({ name, label, onSave, onDone }: {
  name: string; label: string; onSave: (name: string) => void; onDone: () => void;
}) {
  const finished = useRef(false);
  const finish = (value: string | null) => {
    if (finished.current) return;
    finished.current = true;
    const trimmed = value?.trim() ?? "";
    if (trimmed && trimmed !== name) onSave(trimmed);
    onDone();
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") finish(event.currentTarget.value);
    if (event.key === "Escape") {
      event.preventDefault();
      finish(null);
    }
  };
  return (
    <input className="name-field" aria-label={label} defaultValue={name} maxLength={LONGEST_NAME} autoFocus
      onFocus={(event) => event.currentTarget.select()} onKeyDown={keys} onBlur={(event) => finish(event.currentTarget.value)} />
  );
}

export function SessionRow({ session, act }: { session: SessionSummary; act: Act }) {
  const [mode, setMode] = useState<"idle" | "rename" | "remove">("idle");
  const question = useId();
  const open = () => void act(retouch.openSession(session.id));
  return (
    <li className="session-row" data-kind={session.kind} onDoubleClick={mode === "idle" ? open : undefined}>
      <div className="session-text">
        {mode === "rename"
          ? <NameField name={session.name} label="Session name" onSave={(name) => void act(retouch.renameSession(session.id, name))}
            onDone={() => setMode("idle")} />
          : <h3 className="session-name">{session.name}</h3>}
        <p className="muted">
          {photoCount(session.photoCount)}
          {session.kind === "lightroom" && <span className="tag">Lightroom</span>}
        </p>
        {/* Under the name, where it can take more lines: beside the buttons it would push the name out of the row. */}
        {mode === "remove" && <p id={question} className="muted">Remove this session? Its retouching is deleted and can’t be brought back. Exports that are not finished are stopped. The photos stay on your disk.</p>}
      </div>
      {mode === "remove" ? (
        <div className="row-actions" role="group" aria-label="Remove this session" aria-describedby={question}>
          <button type="button" className="button" onClick={() => void act(retouch.removeSession(session.id))}>Remove</button>
          <button type="button" className="button button-quiet" onClick={() => setMode("idle")}>Cancel</button>
        </div>
      ) : (
        <div className="row-actions">
          <button type="button" className="button" onClick={open}>Open</button>
          <button type="button" className="button button-quiet" onClick={() => setMode("rename")}>Rename</button>
          <button type="button" className="button button-quiet" onClick={() => setMode("remove")}>Remove</button>
        </div>
      )}
    </li>
  );
}

/** The first screen: the sessions, newest opened first, and the ways to start a new one. */
export function SessionsScreen({ state, act, children }: { state: AppState; act: Act; children: ReactNode }) {
  const drop = useFileDrop((paths) => void act(retouch.dropPaths(null, paths)));
  const [accountOpen, setAccountOpen] = useState(false);
  useMenu(NO_SESSION_MENU, { "open-account": () => setAccountOpen(true) });
  const { sessions } = state;
  return (
    <div className="screen sessions-screen" {...drop.handlers}>
      <header className="topbar">
        <h1 className="app-name brand"><img className="brand-mark" src="brand/ur-retouch-64.png" alt="" width={24} height={24} />Ultimate Retoucher</h1>
        <AccountStatus account={state.account} />
      </header>
      {children}
      <main className="sessions">
        <div className="sessions-left">
          <section className="drop-zone drop-area" aria-label="Import photos">
            <img className="drop-mark" src="brand/ur-retouch-256.png" alt="" width={72} height={72} />
            <p className="drop-title">Drop photos or folders here</p>
            <p className="muted">Your originals are never changed.</p>
            <div className="drop-buttons">
              <button type="button" className="button" onClick={() => void act(retouch.openPhotos())}>Choose files</button>
              <button type="button" className="button button-primary" onClick={() => void act(retouch.openFolder())}>Choose folder</button>
            </div>
          </section>
          {sessions.length > 0 && (
            <>
              <h2 className="section-title">Sessions</h2>
              <ul className="session-list">{sessions.map((session) => <SessionRow key={session.id} session={session} act={act} />)}</ul>
            </>
          )}
        </div>
        {state.lastImport && <ImportPanel report={state.lastImport} act={act} />}
      </main>
      <ExportQueue queue={state.exports} act={act} />
      <footer className="statusbar">
        <p role="status" data-engine={state.engine}>{ENGINE_WORDS[state.engine]}</p>
        <span>Version {state.version}</span>
      </footer>
      {accountOpen && <AccountPanel account={state.account} onClose={() => setAccountOpen(false)} />}
      {drop.over && <div className="drop-overlay" aria-hidden="true"><p>Drop to start a new session</p></div>}
    </div>
  );
}
