import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AccountView, Result } from "../shared/contract.ts";
import { accountBusy } from "./account-busy.ts";
import { settle } from "./app.tsx";
import {
  creditsLine, deviceRows, devicesLine, lastCheckedLine, messageLine, OFFLINE_FREE_NOTE, panelActions, planLine, stateLine, untilLine, type PanelAction,
} from "./account-state.ts";

const { retouch } = window;

const BUTTON_WORDS: Record<PanelAction, string> = {
  signIn: "Sign in", renew: "Renew now", signOut: "Sign out of this computer", devices: "Manage devices",
};

/** The top bar's line for a licence state that needs attention; nothing for the others. Account itself is in the menu. */
export function AccountStatus({ account }: { account: AccountView }) {
  const line = stateLine(account);
  if (line?.tone !== "warn") return null;
  return <p className="account-status" role="status" data-state={account.state} title={line.text}>{line.text}</p>;
}

/** The Account panel: who is signed in, the licence on this device, the devices, the offline credits and the buttons. */
export function AccountPanel({ account, onClose }: { account: AccountView; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // One bridge call at a time: a second Sign in click must not start a second browser sign-in.
  const [working, setWorking] = useState<PanelAction | null>(null);
  const busy = useSyncExternalStore(accountBusy.subscribe, accountBusy.get);
  const [error, setError] = useState<string | null>(null);
  const now = Date.now();
  const plan = planLine(account);
  const until = untilLine(account);
  const devices = devicesLine(account);
  const credits = creditsLine(account);
  const line = stateLine(account);
  const message = messageLine(account);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  const run = async (action: PanelAction) => {
    if (accountBusy.get()) return;
    accountBusy.set(true);
    setWorking(action);
    setError(null);
    const call: Promise<Result<unknown>> = action === "signIn" ? retouch.accountSignIn() : action === "renew" ? retouch.accountRenew()
      : action === "signOut" ? retouch.accountSignOut() : retouch.accountOpenDevices();
    const result = await settle(call);
    accountBusy.set(false);
    setWorking(null);
    if (!result.ok) setError(result.message);
  };
  const button = (action: PanelAction) => (
    <button key={action} type="button" className={action === "signIn" ? "button button-primary" : "button"} disabled={busy}
      onClick={() => void run(action)}>{working === action ? "Working…" : BUTTON_WORDS[action]}</button>
  );
  const actions = panelActions(account.state);
  const has = (action: PanelAction) => actions.includes(action);
  // Each button sits beside the line it acts on; one with no such line on show goes under the lines.
  const beside: PanelAction[] = [...(account.email ? ["signOut" as const] : []), ...(until ? ["renew" as const] : []), ...(devices ? ["devices" as const] : [])];
  const rest = actions.filter((action) => !beside.includes(action));

  return (
    <dialog ref={dialog} className="dialog account-dialog" role="dialog" aria-label="Account" onClose={onClose}>
      <div className="dialog-body">
        <div className="account-head">
          <h2>Account</h2>
          <button type="button" className="button button-quiet button-small button-icon" aria-label="Close" title="Close" onClick={() => dialog.current?.close()}>×</button>
        </div>
        {account.email && (
          <div className="account-line">
            <p className="account-email" title={account.email}>{account.email}</p>
            {has("signOut") && button("signOut")}
          </div>
        )}
        {plan && <p className="account-plan">{plan}</p>}
        {until && (
          <div className="account-line">
            <p className="account-until" data-tone={account.state === "expiring" ? "warn" : undefined}>{until}</p>
            {has("renew") && button("renew")}
          </div>
        )}
        {devices && (
          <div className="account-line">
            <p>{devices}</p>
            {has("devices") && button("devices")}
          </div>
        )}
        {account.devices.length > 0 || (account.devicesTotal ?? 0) > 0 ? (
          <>
            <ul className="account-devices" aria-label="Devices">
              {deviceRows(account, now).map((row, i) => (
                <li key={i}><span className="account-bullet" aria-hidden="true">•</span><span>{row.name}{row.facts && <span className="muted"> — {row.facts}</span>}</span></li>
              ))}
            </ul>
            <p className="muted account-note">{OFFLINE_FREE_NOTE}</p>
          </>
        ) : null}
        {credits && <p className="account-credits">{credits.map((part) => <span key={part}>{part}</span>)}</p>}
        {account.email && <p className="muted">{lastCheckedLine(account.lastSyncAt, now)}</p>}
        {line && <p className="account-state" data-tone={line.tone}>{line.text}</p>}
        {message && <p className="account-state" data-tone="warn">{message}</p>}
        {rest.length > 0 && <div className="dialog-footer account-actions">{rest.map(button)}</div>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </dialog>
  );
}
