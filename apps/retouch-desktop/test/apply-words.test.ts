import assert from "node:assert/strict";
import { test } from "node:test";
import { appliedLine, applyTargets, selectedLabel } from "../src/renderer/apply-words.ts";

const photo = (id: string, takesTools = true) => ({ id, takesTools });
const PHOTOS = [photo("a"), photo("b"), photo("c", false), photo("d")];

test("applyTargets: every other photo, or the selected ones, that can take the tools, never the open photo", () => {
  assert.deepEqual(applyTargets(PHOTOS, "a", null), { ids: ["b", "d"], asked: 3, refusal: null });
  assert.deepEqual(applyTargets(PHOTOS, "a", new Set(["d", "a", "c"])), { ids: ["d"], asked: 2, refusal: null });
  assert.deepEqual(applyTargets([photo("a")], "a", null), { ids: [], asked: 0, refusal: null });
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
