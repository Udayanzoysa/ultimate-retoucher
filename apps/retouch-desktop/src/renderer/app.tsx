import { Component, useCallback, useEffect, useState, type ReactNode } from "react";
import type { AppState, Result } from "../shared/contract.ts";
import { SessionView } from "./session-view.tsx";
import { engineProblem } from "./engine-words.ts";
import { SessionsScreen } from "./sessions-screen.tsx";
import { ImportBanner } from "./import-panel.tsx";

const { retouch } = window;

/** The same words the main process uses for a failure that has no message of its own. */
export const GENERIC = "Something went wrong. Please try again.";

/** Runs a bridge call. A failure's message is shown in the window's message area; the result is returned either way. */
export type Act = <T>(call: Promise<Result<T>>) => Promise<Result<T>>;

/** A bridge call that rejects (the main process is gone, say) becomes a plain failure, never a stack. */
export function settle<T>(call: Promise<Result<T>>): Promise<Result<T>> {
  return call.catch((): Result<T> => ({ ok: false, code: "unexpected", message: GENERIC }));
}

/** "1 photo", "8 photos". */
export const photoCount = (n: number) => (n === 1 ? "1 photo" : `${n} photos`);

/** The engine when it can't be used, the notice and the message area, shown under each screen's top bar. */
function Banners({ state, problem, onClear, act }: { state: AppState; problem: string | null; onClear: () => void; act: Act }) {
  const { notice, lastImport } = state;
  const engine = engineProblem(state);
  return (
    <>
      {engine && (
        <div className="banner banner-problem" role="alert">
          <p>{engine}</p>
        </div>
      )}
      {lastImport && state.current?.id === lastImport.sessionId && <ImportBanner report={lastImport} act={act} />}
      {notice && (
        <section className="banner banner-notice" aria-labelledby="notice-title">
          <div>
            <h2 id="notice-title">{notice.title}</h2>
            {notice.lines.length > 0 && <ul>{notice.lines.map((line, i) => <li key={i}>{line}</li>)}</ul>}
          </div>
          <button type="button" className="button button-quiet" onClick={() => void act(retouch.dismissNotice())}>Dismiss</button>
        </section>
      )}
      {problem && (
        <div className="banner banner-problem" role="alert">
          <p>{problem}</p>
          <button type="button" className="button button-quiet" onClick={onClear}>Dismiss</button>
        </div>
      )}
    </>
  );
}

/** The sessions screen, or the session the main process says is open. */
function Screens() {
  const [state, setState] = useState<AppState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const act = useCallback<Act>(async (call) => {
    const result = await settle(call);
    if (!result.ok) setProblem(result.message);
    return result;
  }, []);

  useEffect(() => {
    const stop = retouch.onState(setState);
    void settle(retouch.getState()).then((result) => {
      if (result.ok) setState((current) => current ?? result.value);
      else setProblem(result.message);
    });
    return stop;
  }, []);

  // A file dropped outside a drop area must not open in the window.
  useEffect(() => {
    const block = (event: DragEvent) => event.preventDefault();
    document.addEventListener("dragover", block);
    document.addEventListener("drop", block);
    return () => {
      document.removeEventListener("dragover", block);
      document.removeEventListener("drop", block);
    };
  }, []);

  if (!state) return <main className="loading"><p role="status">{problem ?? "Opening your sessions…"}</p></main>;
  const banners: ReactNode = <Banners state={state} problem={problem} onClear={() => setProblem(null)} act={act} />;
  return state.current
    ? <SessionView key={state.current.id} state={state} session={state.current} act={act}>{banners}</SessionView>
    : <SessionsScreen state={state} act={act}>{banners}</SessionsScreen>;
}

/**
 * A screen that fails to draw shows the plain message, never an empty window or a stack. Try again draws the screens
 * afresh, from the main process's state.
 */
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="loading">
        <div className="failed" role="alert">
          <p>{GENERIC}</p>
          <button type="button" className="button" onClick={() => this.setState({ failed: false })}>Try again</button>
        </div>
      </main>
    );
  }
}

/** The window. */
export function App() {
  return <ErrorBoundary><Screens /></ErrorBoundary>;
}
