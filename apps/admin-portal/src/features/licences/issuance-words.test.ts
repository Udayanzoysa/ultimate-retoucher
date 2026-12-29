import assert from "node:assert/strict";
import { test } from "node:test";
import { deviceKeyLine, issuanceCells, issuanceStatusLabel, unpaidLine } from "./issuance-words.ts";

test("issuanceStatusLabel names each status in any case and spaces out unknown ones", () => {
  assert.equal(issuanceStatusLabel("pending"), "Pending");
  assert.equal(issuanceStatusLabel("ISSUED"), "Issued");
  assert.equal(issuanceStatusLabel("failed"), "Failed");
  assert.equal(issuanceStatusLabel("superseded"), "Replaced");
  assert.equal(issuanceStatusLabel("half_done"), "Half done");
  assert.equal(issuanceStatusLabel(""), "—");
});

test("deviceKeyLine gives the date or says there is no key", () => {
  assert.equal(deviceKeyLine("2026-12-23T08:35:00Z"), "Device key set 23 Dec 2026, 14:05");
  assert.equal(deviceKeyLine(null), "No device key yet");
  assert.equal(deviceKeyLine("not a date"), "No device key yet");
});

test("issuanceCells shows dates, budget and spent, with a dash for what is not known", () => {
  const row = { id: "i1", status: "issued", issuedAt: "2026-12-23T08:35:00Z", expiresAt: "2027-01-22T08:35:00Z", budget: 20, spent: 3 };
  assert.deepEqual(issuanceCells(row), { status: "Issued", issued: "23 Dec 2026, 14:05", expires: "22 Jan 2027, 14:05", budget: "20", spent: "3" });
  assert.deepEqual(issuanceCells({ ...row, status: "pending", issuedAt: null, spent: null }), { status: "Pending", issued: "—", expires: "22 Jan 2027, 14:05", budget: "20", spent: "—" });
  assert.equal(issuanceCells({ ...row, budget: 0, spent: 0 }).spent, "0");
});

test("unpaidLine counts unpaid offline exports and is silent at zero", () => {
  assert.equal(unpaidLine(3), "Unpaid offline exports: 3");
  assert.equal(unpaidLine(1), "Unpaid offline exports: 1");
  assert.equal(unpaidLine(0), null);
  assert.equal(unpaidLine(undefined), null);
});
