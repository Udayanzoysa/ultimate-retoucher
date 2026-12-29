import assert from "node:assert/strict";
import { test } from "node:test";
import type { Licence, LicencePlace } from "./licence-data.ts";
import {
  activatedLine, cooldownNote, devicesUsedLine, freeErrorWords, freeOfflineNote, licenceOnSale, licenceTitle, licenceUntilLine,
  offlineReservedLine, osLabel, placeState,
} from "./licence-words.ts";

const computer = { id: "c1", name: "Studio PC", os: "windows" as const, lastSeenAt: null };
const used: LicencePlace = {
  place: 1, computer, startedAt: null,
  activatedAt: "2026-12-23T08:35:00Z", licenceUntil: "2027-01-22T08:35:00Z", offlineReserved: 20,
};
const empty: LicencePlace = { place: 2, computer: null, startedAt: null, activatedAt: null, licenceUntil: null, offlineReserved: 0 };
function licence(extra: Partial<Licence> = {}): Licence {
  return { id: "l1", kind: "full", status: "active", places: [used, empty], cooldownUntil: null, devicesUsed: 1, devicesTotal: 2, ...extra };
}
const zone = "Asia/Colombo";

test("licenceTitle names full and trial licences", () => {
  assert.equal(licenceTitle(licence(), 0), "Licence 1 · 2 computers");
  assert.equal(licenceTitle(licence({ places: [used] }), 1), "Licence 2 · 1 computer");
  assert.equal(licenceTitle(licence({ kind: "trial", places: [used] }), 0), "Free trial · 1 computer");
});

test("placeState shows an empty place", () => {
  assert.deepEqual(placeState(empty, licence(), new Date()), { label: "Empty", canFree: false, note: null });
});

test("placeState lets an active licence free a used place", () => {
  assert.deepEqual(placeState(used, licence(), new Date()), { label: "In use", canFree: true, note: null });
});

test("placeState turns freeing off until cooldownUntil", () => {
  const cooling = licence({ cooldownUntil: "2026-12-20T08:35:00Z" });
  const before = placeState(used, cooling, new Date("2026-12-20T08:34:59Z"), zone);
  assert.equal(before.note, "You can free a place again after 20 Dec 2026, 14:05.");
  assert.equal(before.canFree, false);
  const after = placeState(used, cooling, new Date("2026-12-20T08:35:00Z"), zone);
  assert.equal(after.canFree, true);
  assert.equal(after.note, null);
});

test("placeState turns freeing off for an ended licence", () => {
  const ended = placeState(used, licence({ status: "ended" }), new Date());
  assert.equal(ended.canFree, false);
  assert.equal(ended.note, "This licence has ended.");
  const revoked = placeState(used, licence({ status: "revoked" }), new Date());
  assert.equal(revoked.canFree, false);
  assert.equal(revoked.note, "This licence was stopped by Ultimate Retoucher.");
});

test("osLabel", () => {
  assert.equal(osLabel("windows"), "Windows");
  assert.equal(osLabel("mac"), "Mac");
});

test("cooldownNote says when a place can be taken again, only while waiting", () => {
  const cooling = licence({ cooldownUntil: "2026-12-20T08:35:00Z" });
  assert.equal(
    cooldownNote(cooling, new Date("2026-12-20T08:34:59Z"), zone),
    "A computer can take a place on this licence again after 20 Dec 2026, 14:05.",
  );
  assert.equal(cooldownNote(cooling, new Date("2026-12-20T08:35:00Z"), zone), null);
  assert.equal(cooldownNote(licence(), new Date(), zone), null);
});

test("freeErrorWords explains cooldown and keeps other messages", () => {
  assert.match(freeErrorWords("cooldown", "x"), /24-hour wait/);
  assert.equal(freeErrorWords("other", "Server words."), "Server words.");
});

test("licenceOnSale needs a licence product with a price", () => {
  const pack = { code: "p", kind: "credit_pack" as const, name: "P", credits: 5, planKind: "plan" as const, price: { amount: "1.00", currency: "LKR" } };
  const licence = { code: "licence", kind: "licence" as const, name: "L", credits: 0, planKind: null, price: { amount: "9.00", currency: "LKR" } };
  assert.equal(licenceOnSale(undefined), false);
  assert.equal(licenceOnSale([]), false);
  assert.equal(licenceOnSale([pack]), false);
  assert.equal(licenceOnSale([pack, { ...licence, price: null }]), false);
  assert.equal(licenceOnSale([pack, licence]), true);
});

test("devicesUsedLine says how many of the places hold a device", () => {
  assert.equal(devicesUsedLine(licence()), "Devices used: 1 of 2");
  assert.equal(devicesUsedLine(licence({ devicesUsed: 0 })), "Devices used: 0 of 2");
  assert.equal(devicesUsedLine(licence({ kind: "trial", places: [used], devicesUsed: 1, devicesTotal: 1 })), "Devices used: 1 of 1");
});
test("devicesUsedLine counts the places when the server leaves the numbers out", () => {
  const old = { ...licence(), devicesUsed: undefined, devicesTotal: undefined } as unknown as Licence;
  assert.equal(devicesUsedLine(old), "Devices used: 1 of 2");
});
test("activatedLine uses the day helper and the zone", () => {
  assert.equal(activatedLine(used, zone), "Activated 23 Dec 2026");
  assert.equal(activatedLine({ ...used, activatedAt: "2026-12-22T20:00:00Z" }, zone), "Activated 23 Dec 2026");
  assert.equal(activatedLine({ ...used, activatedAt: null }, zone), null);
  assert.equal(activatedLine({ ...empty, activatedAt: "2026-12-23T08:35:00Z" }, zone), null);
});
test("licenceUntilLine names the day the licence on the device ends", () => {
  assert.equal(licenceUntilLine(used, zone), "Licence on device until 22 Jan 2027");
  assert.equal(licenceUntilLine({ ...used, licenceUntil: null }, zone), null);
  assert.equal(licenceUntilLine(empty, zone), null);
});
test("offlineReservedLine shows the reserve only when there is one", () => {
  assert.equal(offlineReservedLine(used), "Offline credits reserved: 20");
  assert.equal(offlineReservedLine({ ...used, offlineReserved: 0 }), null);
  assert.equal(offlineReservedLine({ ...used, offlineReserved: undefined as unknown as number }), null);
});
test("freeOfflineNote is the dialog sentence", () => {
  assert.equal(freeOfflineNote, "If the device is offline, it keeps its current licence until it expires.");
});
