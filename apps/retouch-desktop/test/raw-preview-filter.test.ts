import { strict as assert } from "node:assert";
import { test } from "node:test";
import { DEFAULT_RECIPE_V2 } from "../src/shared/raw.ts";
import { rawPreviewFilter } from "../src/renderer/raw-preview-filter.ts";

test("fast preview responds to supported RAW drag controls and clears on final render", () => {
  const base = DEFAULT_RECIPE_V2;
  const edit = { ...base, light: { ...base.light, exposure: 0.5, contrast: 18 }, color: { saturation: 25 } };
  assert.equal(rawPreviewFilter(base, edit), "brightness(1.171) contrast(1.100) saturate(1.250)");
  assert.equal(rawPreviewFilter(edit, edit), undefined);
});

test("fast preview waits for the engine if another RAW operation changed", () => {
  const base = DEFAULT_RECIPE_V2;
  const edit = { ...base, light: { ...base.light, exposure: 0.5, shadows: 12 } };
  assert.equal(rawPreviewFilter(base, edit), undefined);
});
