import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { EngineId } from "../shared/catalogue.ts";
import { PROCESSING_NAMES } from "./processing-names.ts";
import type { AccountView, EngineFacts } from "../shared/contract.ts";
import { settle, type Act } from "./app.tsx";
import { cloudNote, startRefusal } from "./export-facts.ts";

const { retouch } = window;

/**
 * What the account may use, as the main process says: asked when the account changes, when the window comes to the front
 * or the computer goes online or offline, and by `refresh`. Null until the first answer for this account.
 */
export function useEngineFacts(account: AccountView): { facts: EngineFacts | null; refresh: () => void } {
  const [facts, setFacts] = useState<EngineFacts | null>(null);
  const newest = useRef(0);
  const refresh = useCallback(() => {
    const mine = (newest.current += 1);
    void settle(retouch.engineFacts()).then((result) => {
      if (result.ok && mine === newest.current) setFacts(result.value);
    });
  }, []);
  useEffect(() => {
    setFacts(null);
    refresh();
  }, [account.email, account.state, account.plan, refresh]);
  useEffect(() => {
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, [refresh]);
  return { facts, refresh };
}

/** Processing: the session's engine. The cloud can be chosen only when the server allows it; else its reason shows. */
export function EngineChoice({ sessionId, engine, facts, refresh, checking, onChecking, act, onPremium }: {
  sessionId: string;
  engine: EngineId;
  facts: EngineFacts | null;
  refresh: () => void;
  /** A choice is with the server now: no other can be made, and no export can start. */
  checking: boolean;
  onChecking: (checking: boolean) => void;
  act: Act;
  onPremium?: () => void;
}) {
  const id = useId();
  const refusal = startRefusal("retouch4me", facts);
  const choose = async (next: EngineId) => {
    if (next === engine || checking) return;
    if (next !== "local") onChecking(true); // our own engine needs no answer from the server
    const result = await act(retouch.setSessionEngine(sessionId, next));
    onChecking(false);
    if (result.ok && next === "retouch4me") onPremium?.();
    if (!result.ok) refresh(); // the reason may be new, such as being offline now
  };
  const option = (value: EngineId, disabled: boolean) => (
    <label className="engine-option">
      <input type="radio" name={id} value={value} checked={engine === value} disabled={disabled}
        aria-describedby={value === "retouch4me" ? `${id}-premium` : undefined} onChange={() => void choose(value)} />
      <span>{PROCESSING_NAMES[value]}</span>
    </label>
  );
  return (
    <fieldset className="engine-choice">
      <legend className="field-label">Processing</legend>
      <div className="engine-options">
        {option("local", checking)}
        {option("retouch4me", checking || refusal !== null)}
      </div>
      <p className="engine-note" id={`${id}-premium`}>{cloudNote(facts, checking)}</p>
    </fieldset>
  );
}
