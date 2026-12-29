"use client";

import { api, ApiError } from "@founders/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Empty, ErrorNotice, Loading, PageIntro, Panel } from "@/components/customer-ui";
import { appSessionsKey, licencesKey, type AppSession, type Licence } from "./licence-data";
import { dayLabel } from "@/components/dates";
import {
  activatedLine, cooldownNote, devicesUsedLine, freeErrorWords, freeOfflineNote, licenceOnSale, licenceTitle,
  licenceUntilLine, offlineReservedLine, osLabel, placeState,
} from "./licence-words";
import { productsKey, type Product } from "@/features/buy/buy-data";
import styles from "./licences.module.css";

interface FreeTarget { licence: Licence; place: number; name: string }

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function FreeDialog({ target, pending, error, onConfirm, onClose }: {
  target: FreeTarget | null; pending: boolean; error: string; onConfirm: () => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (target && !element.open) element.showModal();
    if (!target && element.open) element.close();
  }, [target]);
  return <dialog
    ref={dialog}
    className="confirm-dialog"
    aria-labelledby={`${id}-title`}
    onClose={onClose}
    onCancel={(event) => { if (pending) event.preventDefault(); }}
  >
    <h2 id={`${id}-title`}>Free this place?</h2>
    <p>{target?.name} loses its place and can’t edit photos until it has a place again. For 24 hours, no computer can take a place on this licence and you can’t free another one.</p>
    <p>{freeOfflineNote}</p>
    {error && <p role="alert" className="field-error">{error}</p>}
    <div className={styles.dialogActions}>
      <button type="button" className="button button-mint" disabled={pending} onClick={onConfirm}>{pending ? "Freeing…" : "Free place"}</button>
      <button type="button" className="button button-secondary" disabled={pending} onClick={() => dialog.current?.close()}>Keep it</button>
    </div>
  </dialog>;
}

export function Licences() {
  const client = useQueryClient();
  const now = useNow();
  const licences = useQuery({ queryKey: licencesKey, queryFn: ({ signal }) => api<Licence[]>("/me/licences/", { signal }) });
  const sessions = useQuery({ queryKey: appSessionsKey, queryFn: ({ signal }) => api<AppSession[]>("/me/app-sessions/", { signal }) });
  const products = useQuery({ queryKey: productsKey, queryFn: ({ signal }) => api<Product[]>("/products/", { signal }) });
  const onSale = licenceOnSale(products.data);
  const [target, setTarget] = useState<FreeTarget | null>(null);
  const [freeing, setFreeing] = useState(false);
  const [freeError, setFreeError] = useState("");
  const [signingOut, setSigningOut] = useState<string | null>(null);
  const [signOutError, setSignOutError] = useState("");
  const opener = useRef<HTMLElement | null>(null);
  const licenceHeadings = useRef(new Map<string, HTMLElement>());
  const sessionsHeading = useRef<HTMLHeadingElement>(null);

  function refresh() {
    return Promise.all([
      client.invalidateQueries({ queryKey: licencesKey }),
      client.invalidateQueries({ queryKey: appSessionsKey }),
    ]);
  }

  function ask(next: FreeTarget, button: HTMLElement) {
    opener.current = button;
    setFreeError("");
    setTarget(next);
  }

  function closeDialog() {
    const licenceId = target?.licence.id;
    setTarget(null);
    setFreeError("");
    const button = opener.current;
    opener.current = null;
    // The opener is disabled once a place is freed (the wait starts): use the licence heading instead.
    const stable = licenceId ? licenceHeadings.current.get(licenceId) : undefined;
    window.setTimeout(() => {
      if (button?.isConnected && !(button as HTMLButtonElement).disabled) button.focus();
      else stable?.focus();
    }, 0);
  }

  async function confirmFree() {
    if (!target) return;
    setFreeing(true);
    setFreeError("");
    try {
      await api(`/me/licences/${target.licence.id}/places/${target.place}/free/`, { method: "POST" });
      await refresh();
      setFreeing(false);
      closeDialog();
    } catch (failure) {
      if (failure instanceof ApiError) {
        setFreeError(freeErrorWords(failure.code, failure.message));
        if (failure.code === "cooldown") void refresh();
      } else setFreeError("We could not free this place. Please try again.");
      setFreeing(false);
    }
  }

  async function signOut(session: AppSession) {
    setSigningOut(session.id);
    setSignOutError("");
    try {
      await api(`/me/app-sessions/${session.id}/revoke/`, { method: "POST" });
      await refresh();
      window.setTimeout(() => sessionsHeading.current?.focus(), 0);
    } catch (failure) {
      setSignOutError(failure instanceof ApiError ? failure.message : "We could not sign this computer out. Please try again.");
    } finally {
      setSigningOut(null);
    }
  }

  return <>
    <PageIntro title="Licences" description="See which computers use your licences, and free a place when you change computer." />
    <div className={styles.stack}>
      {licences.isPending && <Loading label="Loading your licences…" />}
      {licences.isError && <ErrorNotice error={licences.error} onRetry={licences.refetch} />}
      {licences.isSuccess && (licences.data.length === 0
        ? <Empty
          title="You don’t have a licence yet."
          detail={`You can try the app free on one computer with 10 credits.${products.isSuccess && !onSale ? " Licences aren’t on sale yet." : ""}`}
          action={<div className={styles.actions}>
            {onSale && <Link className="button button-mint" href="/buy">Buy a licence</Link>}
            <Link className="button button-secondary" href="/downloads">Download the app</Link>
          </div>}
        />
        : licences.data.map((licence, index) => <Panel key={licence.id} className={styles.licence}>
          <div className={styles.licenceHead}><h2
            tabIndex={-1}
            ref={(element) => { if (element) licenceHeadings.current.set(licence.id, element); else licenceHeadings.current.delete(licence.id); }}
          >{licenceTitle(licence, index)}</h2></div>
          <p className={styles.note}>{devicesUsedLine(licence)}</p>
          {cooldownNote(licence, now) && <p className={styles.note}>{cooldownNote(licence, now)}</p>}
          <ul className={styles.list}>
            {licence.places.map((place) => {
              const state = placeState(place, licence, now);
              const computer = place.computer;
              const placeLines = computer ? [activatedLine(place), licenceUntilLine(place), offlineReservedLine(place)].filter(Boolean) : [];
              return <li className={styles.row} key={place.place}>
                <div className={styles.info}>
                  <strong>{computer ? computer.name : `Place ${place.place}: Empty`}</strong>
                  {computer && <span>{osLabel(computer.os)} · {computer.lastSeenAt ? `Last used ${dayLabel(computer.lastSeenAt)}` : "Not used yet"}</span>}
                  {placeLines.map((line) => <span key={line}>{line}</span>)}
                  {state.note && <span className={styles.note}>{state.note}</span>}
                </div>
                {computer && <button
                  type="button"
                  className="button button-secondary button-small"
                  disabled={!state.canFree}
                  aria-label={`Free this place: ${computer.name}`}
                  onClick={(event) => ask({ licence, place: place.place, name: computer.name }, event.currentTarget)}
                >Free this place</button>}
              </li>;
            })}
          </ul>
        </Panel>))}
      <Panel>
        <div className="panel-heading"><h2 tabIndex={-1} ref={sessionsHeading}>Signed-in computers</h2></div>
        {sessions.isPending && <Loading label="Loading signed-in computers…" />}
        {sessions.isError && <ErrorNotice error={sessions.error} onRetry={sessions.refetch} />}
        {signOutError && <ErrorNotice error={new Error(signOutError)} />}
        {sessions.isSuccess && (sessions.data.length === 0
          ? <Empty title="No computer is signed in." detail="When you sign in to the app, the computer shows here." />
          : <ul className={styles.list}>
            {sessions.data.map((session) => <li className={styles.row} key={session.id}>
              <div className={styles.info}>
                <strong>{session.computer.name}</strong>
                <span>{osLabel(session.computer.os)} · Last used {dayLabel(session.lastUsedAt ?? session.createdAt)}</span>
                {session.computer.blocked && <span className={styles.blocked}>Blocked by Ultimate Retoucher</span>}
              </div>
              <button
                type="button"
                className="button button-secondary button-small"
                disabled={signingOut === session.id}
                aria-label={`Sign out ${session.computer.name}`}
                onClick={() => void signOut(session)}
              >{signingOut === session.id ? "Signing out…" : "Sign out"}</button>
            </li>)}
          </ul>)}
      </Panel>
    </div>
    <FreeDialog target={target} pending={freeing} error={freeError} onConfirm={() => void confirmFree()} onClose={closeDialog} />
  </>;
}
