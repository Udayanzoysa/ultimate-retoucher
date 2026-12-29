import assert from "node:assert/strict";
import { test } from "node:test";
import { dayLabel, dayTimeLabel, timeLabel } from "./dates.ts";

const zone = "Asia/Colombo";

test("dayLabel writes Sep, not Sept", () => {
  assert.equal(dayLabel("2026-09-19T08:00:00Z", zone), "19 Sep 2026");
});

test("dayLabel and dayTimeLabel write December", () => {
  assert.equal(dayLabel("2026-12-20T08:35:00Z", zone), "20 Dec 2026");
  assert.equal(dayTimeLabel("2026-12-20T08:35:00Z", zone), "20 Dec 2026, 14:05");
});

test("timeLabel is 24-hour and rolls over to 00:05", () => {
  assert.equal(timeLabel("2026-12-20T08:35:00Z", zone), "14:05");
  assert.equal(timeLabel("2026-12-20T18:35:00Z", zone), "00:05");
  assert.equal(dayTimeLabel("2026-12-20T18:35:00Z", zone), "21 Dec 2026, 00:05");
});

test("a time zone can move the day", () => {
  assert.equal(dayLabel("2026-12-20T20:00:00Z", zone), "21 Dec 2026");
  assert.equal(dayLabel("2026-12-20T20:00:00Z", "UTC"), "20 Dec 2026");
  assert.equal(dayLabel("2026-12-20T20:00:00Z", "Pacific/Auckland"), "21 Dec 2026");
});
