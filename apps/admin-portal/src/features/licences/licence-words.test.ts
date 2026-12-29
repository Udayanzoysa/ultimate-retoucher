import assert from "node:assert/strict";
import { test } from "node:test";
import { computerErrorWords, cooldownLine, licenceStatusFilter, licenceStatusLabel, licenceTitle, licencesPath, osLabel } from "./licence-words.ts";

const place = (n: number) => ({ place: n, computer: null, startedAt: null });

test("licenceTitle names the kind and counts the computers", () => {
  assert.equal(licenceTitle({ kind: "full", places: [place(1), place(2)] }), "Full licence · 2 computers");
  assert.equal(licenceTitle({ kind: "trial", places: [place(1)] }), "Free trial · 1 computer");
});

test("licenceStatusLabel", () => {
  assert.equal(licenceStatusLabel("active"), "Active");
  assert.equal(licenceStatusLabel("ended"), "Ended");
  assert.equal(licenceStatusLabel("revoked"), "Revoked");
});

test("cooldownLine shows a future wait in Sri Lanka time, and nothing for a past or missing one", () => {
  const now = new Date("2026-12-19T10:00:00Z");
  assert.equal(cooldownLine("2026-12-20T08:35:00Z", now), "24-hour wait until 20 Dec 2026, 14:05. No new computer can take a place on this licence, and the customer can’t free a place until then.");
  assert.equal(cooldownLine("2026-12-19T09:00:00Z", now), null);
  assert.equal(cooldownLine(null, now), null);
});

test("osLabel", () => {
  assert.equal(osLabel("windows"), "Windows");
  assert.equal(osLabel("mac"), "Mac");
  assert.equal(osLabel("linux"), "linux");
});

test("licencesPath keeps search, status and customer, and drops empty ones", () => {
  assert.equal(licencesPath({ search: "studio", status: "ended", customer: "", page: 1 }), "/admin/licences/?page=1&search=studio&status=ended");
  assert.equal(licencesPath({ search: "  ", status: "all", customer: "", page: 2 }), "/admin/licences/?page=2");
  assert.equal(licencesPath({ search: "a b&c", status: "bogus", customer: "abc", page: 1 }), "/admin/licences/?page=1&search=a%20b%26c&customer=abc");
});

test("licenceStatusFilter accepts only known values", () => {
  assert.equal(licenceStatusFilter("revoked"), "revoked");
  assert.equal(licenceStatusFilter("x"), "all");
  assert.equal(licenceStatusFilter(null), "all");
});

test("computerErrorWords", () => {
  assert.equal(computerErrorWords.already_blocked, "This computer is already blocked.");
  assert.equal(computerErrorWords.not_blocked, "This computer isn’t blocked.");
  assert.equal(computerErrorWords.already_revoked, "This app sign-in has already ended.");
});
