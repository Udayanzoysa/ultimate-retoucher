import assert from "node:assert/strict";
import { test } from "node:test";
import {
  archLabel,
  compareVersions,
  downloadMeta,
  latestDownloads,
  platformLabel,
  primaryMacDownload,
  primaryWindowsDownload,
  safeDownloadHref,
  sizeLabel,
  type Download,
} from "./release-words.ts";

const item = (over: Partial<Download>): Download => ({
  id: "x", os: "windows", arch: "x64", version: "0.1.0", channel: "stable", size: 1, sha256: "", notes: "", url: "/api/v1/downloads/x/file/", ...over,
});

test("platform names", () => {
  assert.equal(platformLabel("windows"), "Windows");
  assert.equal(platformLabel("mac"), "Mac");
});

test("archLabel names each processor", () => {
  assert.equal(archLabel("windows", "x64"), "64-bit");
  assert.equal(archLabel("windows", "arm64"), "ARM");
  assert.equal(archLabel("mac", "arm64"), "Apple silicon");
  assert.equal(archLabel("mac", "x64"), "Intel");
});

test("sizeLabel rounds", () => {
  assert.equal(sizeLabel(190_840_832), "182 MB");
  assert.equal(sizeLabel(5_452_595), "5.2 MB");
  assert.equal(sizeLabel(10_485_760), "10 MB");
  assert.equal(sizeLabel(10_400_000), "9.9 MB");
  assert.equal(sizeLabel(10_480_000), "10 MB");
  assert.equal(sizeLabel(512_000), "500 KB");
  assert.equal(sizeLabel(0), "Under 1 KB");
  assert.equal(sizeLabel(34), "Under 1 KB");
  assert.equal(sizeLabel(1023), "Under 1 KB");
  assert.equal(sizeLabel(1024), "1 KB");
});

test("compareVersions compares numeric parts, not text", () => {
  assert.ok(compareVersions("0.10.0", "0.9.0") > 0);
  assert.ok(compareVersions("0.2.0", "0.10.0") < 0);
  assert.equal(compareVersions("1.0", "1.0.0"), 0);
});

test("latestDownloads keeps the newest stable per processor", () => {
  const result = latestDownloads([
    item({ id: "w1", version: "0.1.0" }),
    item({ id: "w2", version: "0.9.0" }),
    item({ id: "w3", version: "0.10.0" }),
    item({ id: "w4", version: "0.11.0", channel: "beta" }),
    item({ id: "wa", arch: "arm64", version: "0.2.0" }),
    item({ id: "m1", os: "mac", arch: "arm64", version: "0.2.0" }),
  ]);
  assert.deepEqual(result.windows.map((d) => d.id), ["w3", "wa"]);
  assert.deepEqual(result.mac.map((d) => d.id), ["m1"]);
});

test("latestDownloads shows a beta only when no stable exists", () => {
  const result = latestDownloads([
    item({ id: "b1", os: "mac", arch: "arm64", version: "0.3.0", channel: "beta" }),
    item({ id: "b2", os: "mac", arch: "arm64", version: "0.4.0", channel: "beta" }),
    item({ id: "w1", version: "0.1.0" }),
  ]);
  assert.deepEqual(result.mac.map((d) => d.id), ["b2"]);
  assert.equal(result.mac[0]?.channel, "beta");
  assert.deepEqual(result.windows.map((d) => d.id), ["w1"]);
  assert.deepEqual(latestDownloads([]), { windows: [], mac: [] });
});

test("no size means no size text and no stray separator", () => {
  assert.equal(sizeLabel(null), "");
  assert.equal(sizeLabel(undefined), "");
  assert.equal(downloadMeta(item({ size: null })), "64-bit");
  assert.equal(downloadMeta(item({ size: 190_840_832 })), "64-bit · 182 MB");
  assert.equal(downloadMeta(item({ size: 0 })), "64-bit · Under 1 KB");
  assert.equal(sizeLabel(1023), "Under 1 KB");
});

test("primary installers prefer Windows x64 and Apple silicon Mac from admin releases", () => {
  const armWin = item({ id: "w-arm", os: "windows", arch: "arm64", version: "1.2.0" });
  const x64Win = item({ id: "w-x64", os: "windows", arch: "x64", version: "1.0.0", channel: "beta" });
  const intelMac = item({ id: "m-x64", os: "mac", arch: "x64", version: "1.0.0" });
  const appleMac = item({ id: "m-arm", os: "mac", arch: "arm64", version: "1.1.0" });
  assert.equal(primaryWindowsDownload([armWin, x64Win])?.id, "w-x64");
  assert.equal(primaryMacDownload([intelMac, appleMac])?.id, "m-arm");
  assert.equal(primaryWindowsDownload([]), null);
});

test("safeDownloadHref allows API file paths and HTTPS URLs while blocking unsafe protocols", () => {
  assert.equal(safeDownloadHref("/api/v1/downloads/123/file/"), "/api/v1/downloads/123/file/");
  assert.equal(safeDownloadHref("https://cdn.ultimateretoucher.com/app.exe"), "https://cdn.ultimateretoucher.com/app.exe");
  assert.equal(safeDownloadHref("javascript:alert(1)"), null);
  assert.equal(safeDownloadHref("//evil.test/app.exe"), null);
  assert.equal(safeDownloadHref("http://insecure.example/app.exe"), null);
  assert.equal(safeDownloadHref(""), null);
});
