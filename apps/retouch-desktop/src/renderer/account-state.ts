/**
 * The Account panel's words and decisions: what each licence state says, which buttons it has, how the device rows,
 * credits and times read. Pure, free of React and of the bridge; `account-panel.tsx` only lays out what comes from here.
 * Times are ISO strings, `now` is in ms, and dates are written in local time.
 */
import type { AccountState, AccountView } from "../shared/contract.ts";

/** The same words as the main process's `NEEDS_SIGN_IN`; the renderer cannot import from main. */
export const LOCKED_LINE = "Sign in once online to use the retouch tools and export.";
export const OFFLINE_FREE_NOTE = "A device removed while it’s offline keeps working until its licence on that device ends.";

export type PanelAction = "signIn" | "renew" | "signOut" | "devices";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/** "22 Jan", "22 Jan 2027". */
const dayMonth = (iso: string) => {
  const date = new Date(iso);
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
};
const dayMonthYear = (iso: string) => `${dayMonth(iso)} ${new Date(iso).getFullYear()}`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "Licence on this device until 22 Jan 2027". */
export function untilLine(account: AccountView): string | null {
  return account.licenceUntil === null ? null : `Licence on this device until ${dayMonthYear(account.licenceUntil)}`;
}

/** "Plan: Free", "Plan: Pro"; null without a licence. */
export function planLine(account: AccountView): string | null {
  return account.plan === null ? null : `Plan: ${account.plan === "pro" ? "Pro" : "Free"}`;
}

/** "Devices used: 1 of 2". */
export function devicesLine(account: AccountView): string | null {
  return account.devicesUsed === null || account.devicesTotal === null ? null : `Devices used: ${account.devicesUsed} of ${account.devicesTotal}`;
}

/** "seen now", "seen 5 minutes ago", "seen 3 hours ago", "seen 20 Dec", "not seen yet". */
export function seenWords(lastSeenAt: string | null, now: number): string {
  if (lastSeenAt === null) return "not seen yet";
  const age = now - new Date(lastSeenAt).getTime();
  if (age < 2 * MINUTE) return "seen now";
  if (age < HOUR) return `seen ${plural(Math.floor(age / MINUTE), "minute")} ago`;
  if (age < DAY) return `seen ${plural(Math.floor(age / HOUR), "hour")} ago`;
  return `seen ${dayMonth(lastSeenAt)}`;
}

/** One row per device, then one "(free place)" for each place still free. */
export function deviceRows(account: AccountView, now: number): { name: string; facts: string }[] {
  const rows = account.devices.map((device) => ({
    name: `${device.thisDevice ? (device.os === "mac" ? "This Mac" : "This PC") : device.name} (${device.os === "mac" ? "Mac" : "Windows"})`,
    facts: `activated ${dayMonth(device.activatedAt)}, ${seenWords(device.lastSeenAt, now)}`,
  }));
  const free = account.devicesTotal === null ? 0 : Math.max(0, account.devicesTotal - (account.devicesUsed ?? account.devices.length));
  for (let i = 0; i < free; i++) rows.push({ name: "(free place)", facts: "" });
  return rows;
}

/** The offline credits and the balance, as the parts of one line; null when neither is known. */
export function creditsLine(account: AccountView): string[] | null {
  const parts: string[] = [];
  if (account.offlineCredits) parts.push(`Offline credits: ${account.offlineCredits.left} of ${account.offlineCredits.total}`);
  if (account.balance !== null) parts.push(`Balance: ${plural(account.balance, "credit")}`);
  return parts.length === 0 ? null : parts;
}

/** "Last checked with the server: 2 minutes ago". */
export function lastCheckedLine(lastSyncAt: string | null, now: number): string {
  const prefix = "Last checked with the server: ";
  if (lastSyncAt === null) return `${prefix}never`;
  const age = now - new Date(lastSyncAt).getTime();
  if (age < MINUTE) return `${prefix}just now`;
  if (age < HOUR) return `${prefix}${plural(Math.floor(age / MINUTE), "minute")} ago`;
  if (age < DAY) return `${prefix}${plural(Math.floor(age / HOUR), "hour")} ago`;
  return `${prefix}on ${dayMonthYear(lastSyncAt)}`;
}

/** The line a state says in the panel, and in the top bar when its tone is "warn"; `ok` has none. */
export function stateLine({ state, message }: Pick<AccountView, "state" | "message">): { text: string; tone: "quiet" | "warn" } | null {
  switch (state) {
    case "signedOut": return { text: "Sign in once online. After that the app works offline for 30 days.", tone: "quiet" };
    case "expiring": return { text: "Your licence on this device ends soon. Connect online once to renew it.", tone: "warn" };
    case "expired": return { text: "Your licence on this device has expired. Reconnect to renew.", tone: "warn" };
    // The main process says why the server refused this computer; without a reason the device was removed.
    case "revoked": return { text: message ?? "This device was removed from the licence.", tone: "warn" };
    case "clockBack": return { text: "The clock on this computer moved back. Connect once to continue.", tone: "warn" };
    case "noKeyStore": return { text: "This computer cannot keep the licence safely (system protected storage is off).", tone: "warn" };
    default: return null;
  }
}

/** What the server said, under the state's line; null when that line says it already. */
export function messageLine({ state, message }: Pick<AccountView, "state" | "message">): string | null {
  return state === "revoked" ? null : message;
}

/** The buttons a state has, in order. */
export function panelActions(state: AccountState): PanelAction[] {
  switch (state) {
    case "signedOut": return ["signIn"];
    case "ok": case "expiring": case "expired": return ["signOut", "renew", "devices"];
    case "revoked": return ["devices", "signIn"];
    case "clockBack": return ["renew"];
    case "noKeyStore": return [];
  }
}

/** The retouch tools work only under a valid licence. */
export function toolsLocked(state: AccountState): boolean {
  return state !== "ok" && state !== "expiring";
}

/** What the Retouch panel says while the tools are locked: the sign-in line when signed out, else the state's own line. */
export function lockedWords(account: Pick<AccountView, "state" | "message">): string {
  return account.state === "signedOut" ? LOCKED_LINE : stateLine(account)?.text ?? LOCKED_LINE;
}
