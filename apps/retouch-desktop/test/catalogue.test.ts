import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  CATALOGUE, CATALOGUE_VERSION, CLOUD_RECIPE, ENGINE_NAMES, MAPPING_VERSION, reasonText, SELECTION_VERSION, toolEntry,
} from "../src/shared/catalogue.ts";
import { DEFAULT_RETOUCH, FABRIC_MARKS, MARK_LARGEST, MARK_SMALLEST, rangeOf, TOOL_NAMES, TOOL_ORDER } from "../src/shared/retouch.ts";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/catalogue-v1.json", import.meta.url), "utf8")) as unknown;

test("the app's catalogue is the shared contract file", () => {
  assert.deepEqual(CATALOGUE, fixture);
  assert.deepEqual(
    [CATALOGUE_VERSION, SELECTION_VERSION, MAPPING_VERSION, CLOUD_RECIPE],
    [CATALOGUE.catalogueVersion, CATALOGUE.selectionVersion, CATALOGUE.mappingVersion, CATALOGUE.cloudRecipe],
  );
});

test("the tools our engine can run are the app's own seven", () => {
  const local = CATALOGUE.tools.filter((tool) => tool.local.available).map((tool) => tool.id);
  assert.deepEqual(new Set<string>(local), new Set<string>(TOOL_ORDER));
  assert.equal(local.length, TOOL_ORDER.length);
});

test("every control of our engine has the range and default the app's settings use", () => {
  for (const tool of TOOL_ORDER) {
    const { controls } = toolEntry(tool).local;
    const defaults = DEFAULT_RETOUCH[tool] as unknown as Record<string, unknown>;
    assert.deepEqual(controls.map((c) => c.key), Object.keys(defaults).filter((key) => typeof defaults[key] === "number"), tool);
    for (const control of controls) {
      assert.deepEqual([control.min, control.max], [...rangeOf(tool, control.key)], `${tool}.${control.key}`);
      assert.equal(control.default, defaults[control.key], `${tool}.${control.key}`);
    }
  }
  assert.deepEqual(CATALOGUE.marks, { most: FABRIC_MARKS, smallest: MARK_SMALLEST, largest: MARK_LARGEST });
});

test("names and reasons come from the catalogue", () => {
  assert.equal(TOOL_NAMES.heal, "Heal");
  for (const tool of TOOL_ORDER) assert.equal(TOOL_NAMES[tool], toolEntry(tool).name);
  assert.deepEqual(ENGINE_NAMES, { local: "Ultimate Retoucher", retouch4me: "Retouch4me Cloud" });
  assert.equal(reasonText("not_on_engine"), "Not available with Ultimate Retoucher processing yet.");
});
