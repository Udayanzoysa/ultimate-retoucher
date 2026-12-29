"use client";

import { api, ApiError } from "@founders/api-client";
import { MailCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useCustomerSession } from "@/components/customer-shell";
import type { Session } from "@/components/customer-data";
import { PageIntro, Panel } from "@/components/customer-ui";
import { safeNext } from "@/components/safe-next";
import styles from "./verify-email.module.css";
import { cleanCode, codeInputLimit, verifyErrorWords } from "./verify-words";

const waitSeconds = 60;

function failureWords(failure: unknown) {
  if (failure instanceof ApiError && failure.code === "network_error") return failure.message;
  return verifyErrorWords(failure instanceof ApiError ? failure.code : "");
}

function nextLocation() {
  return safeNext(new URLSearchParams(window.location.search).get("next"), window.location.origin);
}

export function VerifyEmail() {
  const router = useRouter();
  const { user, applySession, refresh } = useCustomerSession();
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [waitUntil, setWaitUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const secondsLeft = Math.max(0, Math.ceil((waitUntil - now) / 1000));

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [secondsLeft > 0]);

  function startWait() {
    const start = Date.now();
    setNow(start);
    setWaitUntil(start + waitSeconds * 1000);
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      const session = await api<Session>("/auth/email/verify/", { method: "POST", body: { code } });
      applySession(session);
      router.replace(nextLocation());
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "already_verified") void refresh();
      setError(failureWords(failure));
      setPending(false);
    }
  }

  async function sendNew() {
    setError("");
    setSent(false);
    setSending(true);
    try {
      await api("/auth/email/send-code/", { method: "POST" });
      setSent(true);
      startWait();
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "already_verified") void refresh();
      if (failure instanceof ApiError && failure.code === "throttled") startWait();
      setError(failureWords(failure));
    } finally {
      setSending(false);
    }
  }

  if (user.emailVerified) return (
    <>
      <PageIntro title="Verify your email" />
      <Panel>
        <div className={styles.done}><MailCheck size={22} aria-hidden="true" /><p role="status">Your email is verified.</p></div>
        <button type="button" className="button button-mint" onClick={() => router.replace(nextLocation())}>Continue</button>
      </Panel>
    </>
  );

  return (
    <>
      <PageIntro title="Verify your email" description={`We sent a 6-digit code to ${user.email}.`} />
      <Panel className={styles.panel}>
        <form className={styles.form} onSubmit={verify}>
          <label className="form-field"><span>Code</span>
            <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={codeInputLimit} value={code} required aria-invalid={Boolean(error)} aria-describedby={error ? "verify-error" : undefined} onChange={(event) => setCode(cleanCode(event.target.value))} />
          </label>
          {error && <p id="verify-error" className="field-error" role="alert">{error}</p>}
          {sent && !error && <p role="status">A new code is on its way. Check your email.</p>}
          <div className={styles.actions}>
            <button className="button button-mint" disabled={pending || code.length !== 6}>{pending ? "Checking…" : "Verify"}</button>
            <button type="button" className="button button-secondary" disabled={sending || secondsLeft > 0} onClick={() => void sendNew()}>
              {sending ? "Sending…" : secondsLeft > 0 ? `Send a new code (${secondsLeft}s)` : "Send a new code"}
            </button>
          </div>
        </form>
      </Panel>
    </>
  );
}
