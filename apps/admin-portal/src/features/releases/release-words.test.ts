import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  channelLabel, compareVersions, currentMinimums, minimumVersionWarning, isVersion, publishLabel, releaseActions, releaseName, releaseStatusLabel, systemLabel, uploadProblem,
  type MinimumVersion,
} from "./release-words.ts";

test("compareVersions compares number by number", () => {
  assert.ok(compareVersions("0.10.0", "0.9.0") > 0);
  assert.ok(compareVersions("1.2.3", "1.2.4") < 0);
  assert.ok(compareVersions("2.0.0", "1.99.99") > 0);
  assert.equal(compareVersions("1.2.3", "1.2.3"), 0);
});

test("minimumVersionWarning asks only when no published installer is that version or newer", () => {
  const release = (version: string, status: "draft" | "published" | "withdrawn" = "published", os: "windows" | "mac" = "windows", channel: "stable" | "beta" = "stable") =>
    ({ version, status, os, channel });
  const words = "No published installer for Windows Stable is 1.3.0 or newer. Apps will be told to update to a version they can’t download. Set it anyway?";
  assert.equal(minimumVersionWarning([release("1.2.0")], "windows", "stable", "1.3.0"), words);
  assert.equal(minimumVersionWarning([release("1.3.0")], "windows", "stable", "1.3.0"), null);
  assert.equal(minimumVersionWarning([release("1.10.0")], "windows", "stable", "1.9.0"), null);
  assert.equal(minimumVersionWarning([release("0.9.0")], "windows", "stable", "0.10.0"), "No published installer for Windows Stable is 0.10.0 or newer. Apps will be told to update to a version they can’t download. Set it anyway?");
  // drafts, withdrawn ones and other systems or channels don’t count
  assert.equal(minimumVersionWarning([release("2.0.0", "draft"), release("2.0.0", "withdrawn"), release("2.0.0", "published", "mac"), release("2.0.0", "published", "windows", "beta")], "windows", "stable", "1.3.0"), words);
  assert.equal(minimumVersionWarning([], "mac", "beta", "1.0.0"), "No published installer for Mac Beta is 1.0.0 or newer. Apps will be told to update to a version they can’t download. Set it anyway?");
});

test("isVersion accepts only three numbers with dots", () => {
  assert.equal(isVersion("1.2.3"), true);
  assert.equal(isVersion("10.0.145"), true);
  assert.equal(isVersion("1.2"), false);
  assert.equal(isVersion("v1.2.3"), false);
  assert.equal(isVersion("1.2.3-beta"), false);
  assert.equal(isVersion(" 1.2.3"), false);
});

test("systemLabel names the four systems", () => {
  assert.equal(systemLabel("windows", "x64"), "Windows (x64)");
  assert.equal(systemLabel("windows", "arm64"), "Windows (Arm)");
  assert.equal(systemLabel("mac", "arm64"), "Mac (Apple silicon)");
  assert.equal(systemLabel("mac", "x64"), "Mac (Intel)");
});

test("channel and status words", () => {
  assert.equal(channelLabel("stable"), "Stable");
  assert.equal(channelLabel("beta"), "Beta");
  assert.equal(releaseStatusLabel("draft"), "Draft");
  assert.equal(releaseStatusLabel("published"), "Published");
  assert.equal(releaseStatusLabel("withdrawn"), "Withdrawn");
});

test("releaseName tells a Beta from a Stable of the same version and system", () => {
  const release = { version: "1.0.0", os: "windows", arch: "x64" } as const;
  assert.equal(releaseName({ ...release, channel: "stable" }), "Ultimate Retoucher 1.0.0 Stable for Windows (x64)");
  assert.equal(releaseName({ ...release, channel: "beta" }), "Ultimate Retoucher 1.0.0 Beta for Windows (x64)");
  assert.equal(releaseName({ version: "1.2.0", os: "mac", arch: "arm64", channel: "beta" }), "Ultimate Retoucher 1.2.0 Beta for Mac (Apple silicon)");
});

test("releaseActions: published withdraws, draft and withdrawn publish", () => {
  assert.deepEqual(releaseActions("draft"), ["publish"]);
  assert.deepEqual(releaseActions("published"), ["withdraw"]);
  // The server refuses the same version a second time, so this button is the only way back after a wrong Withdraw.
  assert.deepEqual(releaseActions("withdrawn"), ["publish"]);
});

test("publishLabel says when customers already had it", () => {
  assert.equal(publishLabel("draft"), "Publish");
  assert.equal(publishLabel("withdrawn"), "Publish again");
});

test("the window before Publish again does not promise a download that a newer installer hides", () => {
  const page = readFileSync(new URL("./ReleasesPage.tsx", import.meta.url), "utf8");
  assert.ok(page.includes("It was withdrawn. Customers can download it again, unless a newer one is public."));
});

const row = (id: number, os: "windows" | "mac", channel: "stable" | "beta", version: string, setAt: string): MinimumVersion =>
  ({ id: String(id), os, channel, version, setBy: "owner@example.com", setAt, reason: "Fix" });

test("currentMinimums picks the newest per system and channel", () => {
  const rows = [
    row(4, "windows", "stable", "1.3.0", "2026-12-18T10:00:00+05:30"),
    row(3, "mac", "beta", "0.9.0", "2026-12-17T10:00:00+05:30"),
    row(2, "windows", "stable", "1.2.0", "2026-12-10T10:00:00+05:30"),
    row(1, "windows", "beta", "1.1.0", "2026-12-01T10:00:00+05:30"),
  ];
  const now = currentMinimums(rows);
  assert.equal(now.length, 4);
  assert.equal(now[0]?.version, "1.3.0"); // windows stable
  assert.equal(now[1]?.version, "1.1.0"); // windows beta
  assert.equal(now[2], null); // mac stable: none
  assert.equal(now[3]?.version, "0.9.0"); // mac beta
});

test("currentMinimums does not rely on the order of the rows", () => {
  const rows = [
    row(1, "windows", "stable", "1.2.0", "2026-12-10T10:00:00+05:30"),
    row(2, "windows", "stable", "1.3.0", "2026-12-18T10:00:00+05:30"),
  ];
  assert.equal(currentMinimums(rows)[0]?.version, "1.3.0");
  assert.deepEqual(currentMinimums([]), [null, null, null, null]);
});

test("uploadProblem checks the file or link, the version and the size", () => {
  assert.equal(uploadProblem({ file: null, downloadUrl: "", version: "1.2.3" }), "Choose the installer file or give a download link.");
  assert.equal(uploadProblem({ file: null, downloadUrl: "   ", version: "1.2.3" }), "Choose the installer file or give a download link.");
  assert.equal(uploadProblem({ file: null, downloadUrl: "https://example.com/a.exe", version: "1.2" }), "A version looks like 1.2.3.");
  assert.equal(uploadProblem({ file: { size: 600 * 1024 * 1024 + 1 }, downloadUrl: "", version: "1.2.3" }), "The installer is larger than 600 MB.");
  assert.equal(uploadProblem({ file: { size: 600 * 1024 * 1024 }, downloadUrl: "", version: "1.2.3" }), null);
  assert.equal(uploadProblem({ file: null, downloadUrl: "https://example.com/a.exe", version: "1.2.3" }), null);
});
