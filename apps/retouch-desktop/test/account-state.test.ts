import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccountState, AccountView } from "../src/shared/contract.ts";
import { drawnOf, elementsIn, textOf } from "./drawn.ts";
import {
  creditsLine, deviceRows, devicesLine, lastCheckedLine, LOCKED_LINE, lockedWords, messageLine, OFFLINE_FREE_NOTE, panelActions, planLine, seenWords, stateLine, toolsLocked, untilLine,
} from "../src/renderer/account-state.ts";

/** Local time, so the words do not depend on the machine's zone. */
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m, d, h, min).toISOString();
const NOW = new Date(2026, 11, 23, 12, 0).getTime();
const minutes = (n: number) => new Date(NOW - n * 60_000).toISOString();

const account: AccountView = { state: "ok", email: "customer@example.test", licenceUntil: local(2027, 0, 22), devicesUsed: 1, devicesTotal: 2,
  devices: [{ id: "d1", name: "STUDIO-PC", os: "windows", activatedAt: local(2026, 11, 23, 9), lastSeenAt: local(2026, 11, 23, 11, 59), licenceUntil: local(2027, 0, 22), thisDevice: true }],
  offlineCredits: { left: 18, total: 20 }, balance: 112, lastSyncAt: local(2026, 11, 23, 11, 58), pending: 2, message: null, plan: "free" };

/** The account in this state, with the main process's message or without one. */
const at = (state: AccountState, message: string | null = null) => ({ state, message });
const REFUSED = "Every place on your licence is in use. Free one under Manage devices. You can sign in here 24 hours later.";
const REMOVED = "This device was removed from the licence.";

test("the panel lines in the spec’s words", () => {
  assert.equal(untilLine(account), "Licence on this device until 22 Jan 2027");
  assert.equal(planLine(account), "Plan: Free");
  assert.equal(planLine({ ...account, plan: "pro" }), "Plan: Pro");
  assert.equal(planLine({ ...account, plan: null }), null);
  assert.equal(devicesLine(account), "Devices used: 1 of 2");
  assert.deepEqual(deviceRows(account, NOW), [{ name: "This PC (Windows)", facts: "activated 23 Dec, seen now" }, { name: "(free place)", facts: "" }]);
  assert.deepEqual(creditsLine(account), ["Offline credits: 18 of 20", "Balance: 112 credits"]);
  assert.equal(lastCheckedLine(account.lastSyncAt, NOW), "Last checked with the server: 2 minutes ago");
});

test("each state’s line and buttons", () => {
  assert.deepEqual(stateLine(at("signedOut")), { text: "Sign in once online. After that the app works offline for 30 days.", tone: "quiet" });
  assert.deepEqual(stateLine(at("expired")), { text: "Your licence on this device has expired. Reconnect to renew.", tone: "warn" });
  assert.deepEqual(stateLine(at("revoked")), { text: REMOVED, tone: "warn" });
  assert.deepEqual(stateLine(at("clockBack")), { text: "The clock on this computer moved back. Connect once to continue.", tone: "warn" });
  assert.deepEqual(stateLine(at("noKeyStore")), { text: "This computer cannot keep the licence safely (system protected storage is off).", tone: "warn" });
  assert.equal(stateLine(at("ok")), null);
  assert.deepEqual(stateLine(at("expiring")), { text: "Your licence on this device ends soon. Connect online once to renew it.", tone: "warn" });
  assert.deepEqual(panelActions("signedOut"), ["signIn"]);
  assert.deepEqual(panelActions("ok"), ["signOut", "renew", "devices"]);
  assert.deepEqual(panelActions("expiring"), ["signOut", "renew", "devices"]);
  assert.deepEqual(panelActions("expired"), ["signOut", "renew", "devices"]);
  assert.deepEqual(panelActions("revoked"), ["devices", "signIn"]);
  assert.deepEqual(panelActions("clockBack"), ["renew"]);
  assert.deepEqual(panelActions("noKeyStore"), []);
  assert.equal(toolsLocked("ok"), false);
  assert.equal(toolsLocked("expiring"), false);
  for (const state of ["signedOut", "expired", "revoked", "clockBack", "noKeyStore"] as const) assert.equal(toolsLocked(state), true);
});

test("the states that need attention warn with words; signed out and ok do not", () => {
  for (const state of ["expiring", "expired", "revoked", "clockBack", "noKeyStore"] as const) {
    const line = stateLine(at(state));
    assert.equal(line?.tone, "warn", state);
    assert.ok(line.text.length > 0, state);
  }
  for (const state of ["signedOut", "ok"] as const) assert.notEqual(stateLine(at(state))?.tone, "warn", state);
});

test("a refused computer’s line is the reason the main process gives; the other states keep their own line and the message under it", () => {
  assert.deepEqual(stateLine(at("revoked", REFUSED)), { text: REFUSED, tone: "warn" });
  assert.equal(lockedWords(at("revoked", REFUSED)), REFUSED);
  assert.equal(messageLine(at("revoked", REFUSED)), null);
  assert.deepEqual(stateLine(at("expired", "Words from the server.")), stateLine(at("expired")));
  assert.equal(lockedWords(at("signedOut", "Words from the server.")), LOCKED_LINE);
  for (const state of ["signedOut", "ok", "expired"] as const) assert.equal(messageLine(at(state, "Words from the server.")), "Words from the server.");
  assert.equal(messageLine(at("ok")), null);
});

test("the top bar and the Account panel say why a computer is refused, once each, with the buttons of the state", async () => {
  const status = await drawnOf("src/renderer/account-panel.tsx", "AccountStatus");
  const panel = await drawnOf("src/renderer/account-panel.tsx", "AccountPanel");
  const lines = (tree: unknown) => elementsIn(tree, "p").map(textOf);
  for (const [message, words] of [[REFUSED, REFUSED], [null, REMOVED]] as const) {
    const refused = { ...account, ...at("revoked", message), plan: null, licenceUntil: null, devicesUsed: null, devicesTotal: null, devices: [], offlineCredits: null, balance: null, lastSyncAt: null };
    assert.deepEqual(lines(status({ account: refused }).tree()), [words]);
    const shown = panel({ account: refused, onClose: () => {} }).tree();
    assert.deepEqual(lines(shown), [refused.email, "Last checked with the server: never", words]);
    assert.deepEqual(elementsIn(shown, "button").map(textOf), ["×", "Manage devices", "Sign in"]);
  }
  // A message in a state that has words of its own is still there.
  assert.equal(lines(panel({ account: { ...account, message: "Words from the server." }, onClose: () => {} }).tree()).at(-1), "Words from the server.");
});

test("seen and last-checked words", () => {
  assert.equal(seenWords(null, NOW), "not seen yet");
  assert.equal(seenWords(minutes(1), NOW), "seen now");
  assert.equal(seenWords(minutes(2), NOW), "seen 2 minutes ago");
  assert.equal(seenWords(minutes(5), NOW), "seen 5 minutes ago");
  assert.equal(seenWords(minutes(60), NOW), "seen 1 hour ago");
  assert.equal(seenWords(minutes(180), NOW), "seen 3 hours ago");
  assert.equal(seenWords(local(2026, 11, 20, 8), NOW), "seen 20 Dec");
  assert.equal(lastCheckedLine(null, NOW), "Last checked with the server: never");
  assert.equal(lastCheckedLine(minutes(0), NOW), "Last checked with the server: just now");
  assert.equal(lastCheckedLine(minutes(1), NOW), "Last checked with the server: 1 minute ago");
  assert.equal(lastCheckedLine(minutes(59), NOW), "Last checked with the server: 59 minutes ago");
  assert.equal(lastCheckedLine(minutes(60), NOW), "Last checked with the server: 1 hour ago");
  assert.equal(lastCheckedLine(minutes(5 * 60), NOW), "Last checked with the server: 5 hours ago");
  assert.equal(lastCheckedLine(local(2026, 11, 20, 8), NOW), "Last checked with the server: on 20 Dec 2026");
  assert.deepEqual(creditsLine({ ...account, balance: 1 }), ["Offline credits: 18 of 20", "Balance: 1 credit"]);
  assert.deepEqual(creditsLine({ ...account, offlineCredits: null }), ["Balance: 112 credits"]);
  assert.equal(creditsLine({ ...account, offlineCredits: null, balance: null }), null);
  assert.equal(untilLine({ ...account, licenceUntil: null }), null);
  assert.equal(devicesLine({ ...account, devicesUsed: null }), null);
});

test("another device’s row uses its own name and system", () => {
  const other = { id: "d2", name: "MacBook", os: "mac" as const, activatedAt: local(2026, 11, 1), lastSeenAt: null, licenceUntil: null, thisDevice: false };
  const both = { ...account, devicesUsed: 2, devices: [...account.devices, other] };
  assert.deepEqual(deviceRows(both, NOW), [
    { name: "This PC (Windows)", facts: "activated 23 Dec, seen now" },
    { name: "MacBook (Mac)", facts: "activated 1 Dec, not seen yet" },
  ]);
  assert.equal(deviceRows({ ...both, devices: [{ ...other, thisDevice: true }], devicesUsed: 1 }, NOW)[0]!.name, "This Mac (Mac)");
});

test("the offline-removal note and the lock line", () => {
  assert.equal(OFFLINE_FREE_NOTE, "A device removed while it’s offline keeps working until its licence on that device ends.");
  assert.equal(LOCKED_LINE, "Sign in once online to use the retouch tools and export.");
});

test("what the locked Retouch panel says", () => {
  assert.equal(lockedWords(at("signedOut")), LOCKED_LINE);
  assert.equal(lockedWords(at("expired")), "Your licence on this device has expired. Reconnect to renew.");
  assert.equal(lockedWords(at("revoked")), REMOVED);
  assert.equal(lockedWords(at("clockBack")), "The clock on this computer moved back. Connect once to continue.");
  assert.equal(lockedWords(at("noKeyStore")), "This computer cannot keep the licence safely (system protected storage is off).");
});
