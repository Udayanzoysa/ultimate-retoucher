import assert from "node:assert/strict";
import { test } from "node:test";
import { appliedLine, applyTargets, selectedLabel } from "../src/renderer/apply-words.ts";
import type { RawSettings } from "../src/shared/raw.ts";

const photo = (id: string, takesTools = true) => ({ id, takesTools, status: "ready" as const, raw: null as RawSettings | null });
const PHOTOS = [photo("a"), photo("b"), photo("c", false), photo("d")];

test("applyTargets: every other photo, or the selected ones, that can take the tools, never the open photo", () => {
  assert.deepEqual(applyTargets(PHOTOS, "a", null), { ids: ["b", "d"], asked: 3, refusal: null, leftOut: null });
  assert.deepEqual(applyTargets(PHOTOS, "a", new Set(["d", "a", "c"])), { ids: ["d"], asked: 2, refusal: null, leftOut: null });
  assert.deepEqual(applyTargets([photo("a")], "a", null), { ids: [], asked: 0, refusal: null, leftOut: null });
});

test("the button for the selected photos names the number the question will ask about", () => {
  assert.equal(selectedLabel(applyTargets(PHOTOS, "a", new Set(["a", "b", "c", "d"]))), "Apply to selected photos (2)");
});

test("more photos than can be changed at once are refused in plain words", () => {
  const many = (n: number) => [photo("open"), ...Array.from({ length: n }, (_, i) => photo(`p${i}`)), photo("gone", false)];
  assert.equal(applyTargets(many(5000), "open", null).refusal, null);
  assert.equal(applyTargets(many(5001), "open", null).refusal, "Tools can be applied to at most 5,000 photos at once. Select fewer photos.");
});

test("appliedLine says how many photos changed, and how many were skipped", () => {
  assert.equal(appliedLine(8, 8), "Applied to 8 photos.");
  assert.equal(appliedLine(1, 1), "Applied to 1 photo.");
  assert.equal(appliedLine(3, 2), "Applied to 2 photos. 1 photo was skipped.");
  assert.equal(appliedLine(9, 1), "Applied to 1 photo. 8 photos were skipped.");
});

test("applyTargets says which RAW photos are left out: those still in Camera RAW, not the open photo and not one that is missing", () => {
  const raw = (id: string, hasApplied: boolean) => ({ ...photo(id, false), rawWorkspace: { editing: true, hasApplied } });
  const photos = [raw("open", true), raw("new", false), raw("again", true), { ...raw("gone", false), status: "missing" as const }, photo("c")];
  const leftOut = (selected: ReadonlySet<string> | null) => applyTargets(photos, "open", selected).leftOut;
  assert.equal(leftOut(new Set(["open", "new"])), "1 RAW photo is left out. Open it and press Open in Retoucher first.");
  assert.equal(leftOut(null), "2 RAW photos are left out. Open each one and finish its Camera RAW changes first.");
  assert.equal(leftOut(new Set(["open", "c", "gone"])), null);
  const failed = { ...raw("failed", false), raw: { state: "failed" } as RawSettings };
  assert.equal(applyTargets([...photos, failed], "open", new Set(["open", "failed"])).leftOut, "1 RAW photo is left out. It could not be developed: open it and press Try again.");
  assert.equal(applyTargets([...photos, failed], "open", null).leftOut, "3 RAW photos are left out. Open each one and finish its Camera RAW step first.");
});
