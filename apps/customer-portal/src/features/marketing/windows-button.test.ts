import assert from "node:assert/strict";
import { test } from "node:test";
import type { Download } from "../resources/release-words.ts";
import { windowsButton } from "./windows-button.ts";

const item = (over: Partial<Download> = {}): Download => ({
  id: "w", os: "windows", arch: "x64", version: "1.0.0", channel: "stable", size: 180_236_514, sha256: "ab", notes: "",
  url: "/api/v1/downloads/w/file/", ...over,
});

test("a published installer is offered with the server’s address and its version", () => {
  assert.deepEqual(windowsButton([item({ version: "0.9.0", url: "/old" }), item()]), {
    state: "ready", label: "Download for Windows", href: "/api/v1/downloads/w/file/", name: "Download Ultimate Retoucher 1.0.0 for Windows",
  });
});

test("the button says what is true: coming soon while nothing is published, and nothing before the list is known", () => {
  assert.deepEqual(windowsButton([]), { state: "soon", label: "Windows app: coming soon", href: "/downloads" });
  assert.deepEqual(windowsButton([item({ os: "mac", arch: "arm64" })]), { state: "soon", label: "Windows app: coming soon", href: "/downloads" });
  assert.deepEqual(windowsButton(undefined), { state: "unknown", label: "Windows app", href: "/downloads" });
});

test("an address that is not safe, or a file for ARM only, is not offered here: the button leads to the Downloads page", () => {
  const toDownloads = { state: "unknown", label: "Windows app", href: "/downloads" };
  assert.deepEqual(windowsButton([item({ url: "javascript:alert(1)" })]), toDownloads);
  assert.deepEqual(windowsButton([item({ arch: "arm64" })]), toDownloads);
});
