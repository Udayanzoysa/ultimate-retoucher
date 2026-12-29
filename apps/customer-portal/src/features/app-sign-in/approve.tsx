"use client";

import { api, ApiError } from "@founders/api-client";
import { useEffect, useRef, useState } from "react";
import { useCustomerSession } from "@/components/customer-shell";
import { PageIntro, Panel } from "@/components/customer-ui";
import styles from "./approve.module.css";
import { callbackUrl, parseSignInRequest, signInCanRetry, signInErrorWords, type SignInRequest } from "./sign-in-request";

type Phase = "idle" | "working" | "done";

export function ApproveSignIn() {
  const { user } = useCustomerSession();
  const [request, setRequest] = useState<SignInRequest | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const [canRetry, setCanRetry] = useState(true);
  const busy = useRef(false);

  // The link is read once. The page never calls the server for a bad link.
  useEffect(() => setRequest(parseSignInRequest(new URLSearchParams(window.location.search))), []);

  if (!request) return <PageIntro title="Sign in to the app" />;
  if (!request.ok) return (
    <>
      <PageIntro title="Sign in to the app" />
      <Panel className={styles.panel}><p role="alert">This sign-in link isn’t valid. Start signing in again from Ultimate Retoucher.</p></Panel>
    </>
  );

  const { challenge, computer, redirect, state } = request;

  async function allow() {
    if (busy.current) return;
    busy.current = true;
    setError("");
    setPhase("working");
    try {
      // The code goes straight to the redirect. It is never kept, shown or logged.
      const { code } = await api<{ code: string }>("/app/sign-in/approve/", { method: "POST", body: { codeChallenge: challenge, computerName: computer } });
      setPhase("done");
      window.location.assign(callbackUrl(redirect, { code, state }));
    } catch (failure) {
      const code = failure instanceof ApiError ? failure.code : "";
      setError(signInErrorWords(code, failure instanceof ApiError ? failure.message : ""));
      setCanRetry(signInCanRetry(code));
      setPhase("idle");
      busy.current = false;
    }
  }

  function cancel() {
    if (busy.current) return;
    busy.current = true;
    setPhase("done");
    window.location.assign(callbackUrl(redirect, { error: "access_denied", state }));
  }

  if (phase === "done") return (
    <>
      <PageIntro title="Sign in to the app" />
      <Panel className={styles.panel}><p role="status">You can close this tab and go back to Ultimate Retoucher.</p></Panel>
    </>
  );

  const working = phase === "working";
  return (
    <>
      <PageIntro title="Sign in to Ultimate Retoucher on this computer?" />
      <Panel className={styles.panel}>
        <p className={styles.computer}>{computer}</p>
        <p className={styles.email}>You’re signed in as {user.email}.</p>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className={styles.actions}>
          {canRetry && <button type="button" className="button button-mint" disabled={working} onClick={() => void allow()}>{working ? "Allowing…" : error ? "Try again" : "Allow"}</button>}
          <button type="button" className="button button-secondary" disabled={working} onClick={cancel}>Cancel</button>
        </div>
      </Panel>
    </>
  );
}
