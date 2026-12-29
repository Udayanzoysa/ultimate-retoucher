import assert from "node:assert/strict";
import { test } from "node:test";
import { computeRows, countWords, countedWords, creditLines, defaultRange, gateWords, hoursMinutes, simulatedLines, sizeWords, storageRows, uncertainWords, vendorCounts } from "./usage-words.ts";

const usage = {
  accepted: 1200, completed: 1100, failed: 40, overdue: 3, resent: 2, vendorCredits: 1160, customerCreditsCaptured: 2200,
  simulated: { accepted: 7, vendorCredits: 6 },
  gate: { pausedUntil: null, reason: null },
};

test("bytes are written as MB or GB", () => {
  assert.equal(sizeWords(0), "0 MB");
  assert.equal(sizeWords(1024), "Under 0.1 MB");
  assert.equal(sizeWords(5 * 1024 ** 2), "5.0 MB");
  assert.equal(sizeWords(1024 ** 3), "1.0 GB");
  assert.equal(sizeWords(1500 * 1024 ** 3), "1,500.0 GB");
});

test("seconds are written as hours and minutes", () => {
  assert.equal(hoursMinutes(0), "0 min");
  assert.equal(hoursMinutes(20), "Under 1 min");
  assert.equal(hoursMinutes(60), "1 min");
  assert.equal(hoursMinutes(3900), "1 h 5 min");
  assert.equal(hoursMinutes(7199), "2 h 0 min");
  assert.equal(hoursMinutes(4_000_000), "1,111 h 7 min");
});

test("vendor credits and customer credits are two lines", () => {
  assert.deepEqual(creditLines(usage), [
    { label: "Vendor credits", value: "1,160" },
    { label: "Customer credits charged for these jobs", value: "2,200" },
  ]);
});

test("customer credits carry Simulated billing only while the server says so", () => {
  assert.deepEqual(creditLines({ ...usage, billingSimulated: true }), [
    { label: "Vendor credits", value: "1,160" },
    { label: "Customer credits charged for these jobs", value: "2,200", note: "Simulated billing" },
  ]);
  assert.deepEqual(creditLines({ ...usage, billingSimulated: false }), creditLines(usage));
});

test("the vendor counts have their own words, and simulated numbers stay apart", () => {
  assert.deepEqual(vendorCounts(usage), [
    { label: "Accepted", value: "1,200" },
    { label: "Finished", value: "1,100" },
    { label: "Failed", value: "40" },
    { label: "Overdue", value: "3" },
    { label: "Sent again", value: "2" },
  ]);
  assert.deepEqual(simulatedLines(usage), [
    { label: "Simulated: accepted", value: "7" },
    { label: "Simulated: vendor credits", value: "6" },
  ]);
  assert.equal(countWords(1234567), "1,234,567");
});

test("jobs released without an answer are told only when there are some", () => {
  assert.equal(uncertainWords({ ...usage, uncertainReleased: 1200 }), "Released without an answer: 1,200. Each may have cost one vendor credit.");
  assert.equal(uncertainWords({ ...usage, uncertainReleased: 0 }), null);
  assert.equal(uncertainWords(usage), null, "an older server does not send the number");
});

test("the gate says until when submissions are paused and why", () => {
  const now = new Date("2026-12-27T06:00:00Z");
  assert.equal(gateWords({ pausedUntil: null, reason: null }, now), "Submissions are not paused.");
  assert.equal(gateWords({ pausedUntil: "2026-12-27T05:00:00Z", reason: "quota" }, now), "Submissions are not paused.");
  assert.equal(gateWords({ pausedUntil: "2026-12-27T06:30:00Z", reason: "rate_limited" }, now), "Submissions paused until 27 Dec 2026, 12:00: rate limit");
  assert.equal(gateWords({ pausedUntil: "2026-12-27T06:30:00Z", reason: "quota" }, now), "Submissions paused until 27 Dec 2026, 12:00: vendor credits used up");
  assert.equal(gateWords({ pausedUntil: "2026-12-27T06:30:00Z", reason: "uncertain" }, now), "Submissions paused until 27 Dec 2026, 12:00: the vendor’s answers are failing");
  assert.equal(gateWords({ pausedUntil: "2026-12-27T06:30:00Z", reason: "vendor_key" }, now), "Submissions paused until 27 Dec 2026, 12:00: the vendor refused our key");
  assert.equal(gateWords({ pausedUntil: "2026-12-27T06:30:00Z", reason: "some_new_reason" }, now), "Submissions paused until 27 Dec 2026, 12:00: some new reason");
  assert.equal(gateWords({ pausedUntil: "2026-12-27T06:30:00Z", reason: null }, now), "Submissions paused until 27 Dec 2026, 12:00");
});

const computeRow = { plan: "free" as const, engine: "local" as const, simulated: false, jobs: 1500, failed: 2, wallSeconds: 3900, cpuSeconds: 7200, megapixels: 12345.67, inputBytes: 1, outputBytes: 2 * 1024 ** 3, peakRssBytes: 1 };
const shownRow = { jobs: "1,500", failed: "2", processing: "1 h 5 min", cpu: "2 h 0 min", megapixels: "12,345.7", output: "2.0 GB" };

test("our processing has one row per plan and engine", () => {
  assert.deepEqual(computeRows([computeRow, { ...computeRow, plan: "pro", engine: "retouch4me" }]), [
    { key: "free-local-real", plan: "Free", engine: "Ultimate Retoucher", ...shownRow },
    { key: "pro-retouch4me-real", plan: "Pro", engine: "Retouch4me Cloud", ...shownRow },
  ]);
});

test("simulated jobs have their own row, marked and with its own key", () => {
  const cloud = { ...computeRow, engine: "retouch4me" as const };
  assert.deepEqual(computeRows([cloud, { ...cloud, simulated: true }]), [
    { key: "free-retouch4me-real", plan: "Free", engine: "Retouch4me Cloud", ...shownRow },
    { key: "free-retouch4me-simulated", plan: "Free", engine: "Retouch4me Cloud", note: "Simulated", ...shownRow },
  ]);
});

test("stored photos show each plan’s total", () => {
  const files = (count: number, bytes: number) => ({ count, bytes });
  assert.deepEqual(storageRows({
    free: { originals: files(1500, 1024 ** 3 / 2), results: files(400, 1024 ** 3 / 4), references: files(100, 1024 ** 3 / 4), total: files(2000, 1024 ** 3) },
    pro: { originals: files(0, 0), results: files(0, 0), references: files(0, 0), total: files(0, 0) },
  }), [
    { plan: "Free", count: "2,000", size: "1.0 GB" },
    { plan: "Pro", count: "0", size: "0 MB" },
  ]);
});

test("stored photos say when they were counted, in Sri Lanka time", () => {
  assert.equal(countedWords("2026-12-27T17:01:00.123456Z"), "Counted 27 Dec 2026, 22:31");
  assert.equal(countedWords("2026-12-27T22:31:00+05:30"), "Counted 27 Dec 2026, 22:31");
});

test("the usage page starts on the last 30 Sri Lanka days", () => {
  assert.deepEqual(defaultRange(new Date("2026-12-27T06:00:00Z")), { from: "2026-11-28", to: "2026-12-27" });
  // 20:00 UTC is already the next day in Sri Lanka.
  assert.deepEqual(defaultRange(new Date("2026-12-31T20:00:00Z")), { from: "2026-12-03", to: "2027-01-01" });
});
