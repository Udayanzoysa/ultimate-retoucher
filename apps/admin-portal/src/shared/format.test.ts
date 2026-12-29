import assert from "node:assert/strict";
import { test } from "node:test";
import { colomboToday, creditCount, formatBytes, formatDate, formatDay, formatMoney, signedCount } from "./format.ts";

test("formatMoney shows cents", () => {
  assert.equal(formatMoney("6900", "LKR"), "LKR 6,900.00");
  assert.equal(formatMoney("17900.5", "LKR"), "LKR 17,900.50");
  assert.equal(formatMoney("1234567.891", "USD"), "USD 1,234,567.89");
});

test("formatDate uses Sri Lanka time", () => {
  assert.equal(formatDate("2026-12-19T08:35:00Z"), "19 Dec 2026, 14:05");
  assert.equal(formatDate("2026-12-31T19:00:00Z"), "1 Jan 2027, 00:30");
  assert.equal(formatDate("2026-12-19T08:35:00+05:30"), "19 Dec 2026, 08:35");
  assert.equal(formatDate(null), "—");
});

test("formatDay", () => {
  assert.equal(formatDay("2026-12-19"), "19 Dec 2026");
  assert.equal(formatDay("2026-12-19T20:00:00Z"), "20 Dec 2026");
});

test("creditCount", () => {
  assert.equal(creditCount(1), "1 credit");
  assert.equal(creditCount(0), "0 credits");
  assert.equal(creditCount(1250), "1,250 credits");
});

test("signedCount", () => {
  assert.equal(signedCount(5), "+5");
  assert.equal(signedCount(-3), "\u22123");
  assert.equal(signedCount(0), "0");
  assert.equal(signedCount(-1250), "\u22121,250");
});

test("formatBytes", () => {
  assert.equal(formatBytes(1000), "Under 1 KB");
  assert.equal(formatBytes(1024), "1 KB");
  assert.equal(formatBytes(171110830), "163.2 MB");
  assert.equal(formatBytes(3 * 1024 ** 3), "3.0 GB");
});

test("colomboToday", () => {
  assert.equal(colomboToday(new Date("2026-12-31T19:00:00Z")), "2027-01-01");
  assert.equal(colomboToday(new Date("2026-12-31T18:29:59Z")), "2026-12-31");
});
