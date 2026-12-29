import assert from "node:assert/strict";
import test from "node:test";
import { cropRect, cropTrims, drawCrop, FULL_CROP, lockCrop, moveCrop } from "../src/renderer/raw-crop.ts";
import { DEFAULT_RECIPE, parseRecipe } from "../src/shared/raw.ts";
import { hasRawCrop } from "../src/shared/raw-stage-c.ts";

test("crop accepts off-center selections and round trips as trims", () => {
  const rect = drawCrop({ x: 72, y: 54 }, { x: 92, y: 78 });
  const geometry = cropTrims(rect);
  assert.deepEqual(geometry, { left: 72, top: 54, right: 8, bottom: 22 });
  assert.deepEqual(cropRect(geometry), rect);
  assert.ok(hasRawCrop(parseRecipe({ ...DEFAULT_RECIPE, geometry })!));
  assert.equal(parseRecipe({ ...DEFAULT_RECIPE, geometry: { top: 54, bottom: 46 } }), null);
});
test("aspect lock and movement stay in the full-frame coordinates", () => {
  assert.deepEqual(lockCrop(FULL_CROP, 1, 2), { left: 25, right: 75, top: 0, bottom: 100 });
  assert.deepEqual(moveCrop({ left: 25, right: 75, top: 0, bottom: 100 }, 50, -50),
    { left: 50, right: 100, top: 0, bottom: 100 });
});
test("lens correction is optional and a known enum", () => {
  assert.deepEqual(parseRecipe({ ...DEFAULT_RECIPE, optics: { correction: 0 } }), DEFAULT_RECIPE);
  assert.deepEqual(parseRecipe({ ...DEFAULT_RECIPE, optics: { correction: 2 } }),
    { ...DEFAULT_RECIPE, optics: { correction: 2 } });
  assert.equal(parseRecipe({ ...DEFAULT_RECIPE, optics: { correction: 3 } }), null);
});
