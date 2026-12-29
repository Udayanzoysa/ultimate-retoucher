import assert from "node:assert/strict";
import { test } from "node:test";
import { fromColomboInput, levelLabel, noticeState, toColomboInput, whereLabel, type Notice } from "./notice-words.ts";

test("fromColomboInput and toColomboInput round-trip", () => {
  assert.equal(toColomboInput("2026-12-19T08:35:00Z"), "2026-12-19T14:05");
  assert.equal(fromColomboInput("2026-12-19T14:05"), "2026-12-19T14:05:00+05:30");
  assert.equal(toColomboInput(fromColomboInput("2026-12-19T14:05")), "2026-12-19T14:05");
  // The same moment sent with another offset still shows in Sri Lanka time.
  assert.equal(toColomboInput("2026-12-19T14:05:00+05:30"), "2026-12-19T14:05");
  // Crossing midnight and the new year.
  assert.equal(toColomboInput("2026-12-31T19:00:00Z"), "2027-01-01T00:30");
  assert.equal(fromColomboInput("2027-01-01T00:30"), "2027-01-01T00:30:00+05:30");
  // Empty values.
  assert.equal(toColomboInput(null), "");
  assert.equal(toColomboInput(""), "");
  assert.equal(toColomboInput("not a date"), "");
  assert.equal(fromColomboInput(""), null);
  assert.equal(fromColomboInput("   "), null);
});

const base: Notice = {
  id: "n1", title: "T", body: "B", where: "both", level: "info", startsAt: null, endsAt: null, publishedAt: "2026-12-01T00:00:00Z", isActive: true,
};
const now = new Date("2026-12-19T08:35:00Z");

test("noticeState: hidden, scheduled, ended, showing", () => {
  assert.equal(noticeState({ ...base, isActive: false }, now), "Hidden");
  assert.equal(noticeState({ ...base, isActive: false, startsAt: "2027-01-01T00:00:00Z" }, now), "Hidden");
  assert.equal(noticeState({ ...base, startsAt: "2026-12-20T00:00:00Z" }, now), "Scheduled");
  assert.equal(noticeState({ ...base, endsAt: "2026-12-19T08:00:00Z" }, now), "Ended");
  assert.equal(noticeState({ ...base, endsAt: "2026-12-19T08:35:00Z" }, now), "Ended");
  assert.equal(noticeState(base, now), "Showing");
  assert.equal(noticeState({ ...base, startsAt: "2026-12-19T08:35:00Z", endsAt: "2026-12-30T00:00:00Z" }, now), "Showing");
});

test("whereLabel and levelLabel", () => {
  assert.equal(whereLabel("website"), "Website");
  assert.equal(whereLabel("app"), "App");
  assert.equal(whereLabel("both"), "Website and app");
  assert.equal(levelLabel("info"), "Info");
  assert.equal(levelLabel("warning"), "Warning");
});
