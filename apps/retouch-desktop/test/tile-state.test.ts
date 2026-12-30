import assert from "node:assert/strict";
import { test } from "node:test";
import type { PhotoStatus, PhotoView, QueueStatus } from "../src/shared/contract.ts";
import { tileBadge, tileTitle } from "../src/renderer/tile-state.ts";
import { DEFAULT_RECIPE, NOTHING_REPORTED, type RawSettings } from "../src/shared/raw.ts";
import { defaultCloudTools } from "../src/shared/cloud-tools.ts";
import { DEFAULT_RETOUCH } from "../src/shared/retouch.ts";
import { DEFAULT_SKIN_MASK } from "../src/shared/skin-mask.ts";

const photo = (status: PhotoStatus, exportStatus: QueueStatus | null = null): PhotoView => ({ id: "p1", name: "a.jpg", folder: "C:/x", status, message: null, format: null,
  width: null, height: null, bits: null, profile: null, thumbUrl: null, screenUrl: null, fromLightroom: false, exportStatus, exportEngine: exportStatus && "local", paid: false,
  retouch: DEFAULT_RETOUCH, cloudTools: defaultCloudTools(), takesTools: true, skinMask: DEFAULT_SKIN_MASK, raw: null });

test("tileBadge follows the photo's own status", () => {
  assert.deepEqual(tileBadge(photo("reading")), { text: "Reading…", tone: "muted" });
  assert.deepEqual(tileBadge(photo("missing")), { text: "Missing", tone: "danger" });
  assert.deepEqual(tileBadge(photo("refused")), { text: "Can’t open", tone: "danger" });
  assert.equal(tileBadge(photo("ready")), null);
});

test("tileBadge shows the latest export of a ready photo", () => {
  const badge = (status: QueueStatus) => tileBadge(photo("ready", status));
  assert.deepEqual(badge("waiting"), { text: "Waiting", tone: "muted" });
  assert.deepEqual(badge("working"), { text: "Exporting", tone: "accent" });
  assert.deepEqual(badge("done"), { text: "Exported", tone: "success" });
  assert.deepEqual(badge("failed"), { text: "Export failed", tone: "danger" });
  assert.equal(badge("stopped"), null);
});

test("a photo that is in the cloud is called what the queue calls it", () => {
  const badge = (status: QueueStatus) => tileBadge({ ...photo("ready", status), exportEngine: "retouch4me" });
  assert.deepEqual(badge("working"), { text: "In cloud", tone: "accent" });
  assert.deepEqual([badge("waiting")!.text, badge("done")!.text, badge("failed")!.text], ["Waiting", "Exported", "Export failed"]);
});

test("a photo's own problem wins over an old export", () => {
  assert.deepEqual(tileBadge(photo("missing", "done")), { text: "Missing", tone: "danger" });
});

test("a RAW being developed shows Developing…, a failed one Develop failed, and a ready one its export chip", () => {
  const rawPhoto = (state: RawSettings["state"], exportStatus: QueueStatus | null = null): PhotoView => ({ ...photo("ready", exportStatus), format: "raw",
    raw: { ...NOTHING_REPORTED, recipe: DEFAULT_RECIPE, recipeKey: null, camera: { make: "Canon", model: "EOS R6" }, profiles: [], state, message: null } });
  assert.deepEqual(tileBadge(rawPhoto("provisional")), { text: "Developing…", tone: "muted" });
  assert.deepEqual(tileBadge(rawPhoto("developing", "done")), { text: "Developing…", tone: "muted" });
  assert.deepEqual(tileBadge(rawPhoto("failed", "done")), { text: "Develop failed", tone: "danger" });
  assert.equal(tileBadge(rawPhoto("ready")), null);
  assert.deepEqual(tileBadge(rawPhoto("ready", "done")), { text: "Exported", tone: "success" });
  assert.deepEqual(tileBadge({ ...rawPhoto("developing"), status: "missing" }), { text: "Missing", tone: "danger" });
});

test("a RAW photo that was never opened in Retoucher says Camera RAW when it has no other chip, and its tooltip says what to do", () => {
  const raw = (state: RawSettings["state"], hasApplied: boolean, exportStatus: QueueStatus | null = null): PhotoView => ({ ...photo("ready", exportStatus), name: "a.cr3", format: "raw",
    raw: { ...NOTHING_REPORTED, recipe: DEFAULT_RECIPE, recipeKey: null, camera: { make: "Canon", model: "EOS R6" }, profiles: [], state, message: null },
    rawWorkspace: { editing: !hasApplied, hasApplied } });
  assert.deepEqual(tileBadge(raw("ready", false)), { text: "Camera RAW", tone: "muted" });
  assert.equal(tileBadge(raw("ready", true)), null);
  assert.deepEqual(tileBadge(raw("ready", true, "done")), { text: "Exported", tone: "success" });
  assert.deepEqual(tileBadge(raw("developing", false)), { text: "Developing…", tone: "muted" });
  assert.deepEqual(tileBadge(raw("failed", false)), { text: "Develop failed", tone: "danger" });
  assert.deepEqual(tileBadge({ ...raw("ready", false), status: "missing" }), { text: "Missing", tone: "danger" });

  assert.equal(tileTitle(raw("ready", false)), "a.cr3 — Open this photo and press Open in Retoucher to retouch or export it.");
  assert.equal(tileTitle(raw("ready", true)), "a.cr3");
  assert.equal(tileTitle(raw("failed", false)), "a.cr3"); // Open in Retoucher is off until it is developed
  assert.equal(tileTitle({ ...raw("ready", false), status: "missing", message: "The original isn’t where it was." }), "a.cr3 — The original isn’t where it was.");
  assert.equal(tileTitle(photo("ready")), "a.jpg");
});
