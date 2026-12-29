import assert from "node:assert/strict";
import { test } from "node:test";
import { afterChoices, isTiffLike, withFileType } from "../src/renderer/template-choices.ts";
import { READY_MADE, checkTemplate } from "../src/main/templates.ts";
import type { TemplateBody } from "../src/shared/contract.ts";

const [web, , print, layered] = READY_MADE.map((t) => t.body) as [TemplateBody, TemplateBody, TemplateBody, TemplateBody];

test("choosing URXM gives 16-bit and flat, and drops Open in Photoshop", () => {
  for (const body of [web, { ...print, bits: 8 as const }, layered]) {
    const urxm = withFileType(body, "urxm");
    assert.deepEqual(urxm, { ...body, fileType: "urxm", bits: 16, layers: "flat", after: "nothing" });
    assert.doesNotThrow(() => checkTemplate(urxm));
  }
  assert.equal(withFileType({ ...web, after: "folder" }, "urxm").after, "folder");
});

test("the other file types change the template as before", () => {
  assert.equal(withFileType(print, "jpeg").bits, 8);
  assert.equal(withFileType(web, "tiff").bits, 8);
  assert.equal(withFileType(print, "tiff").bits, 16);
  assert.equal(withFileType(web, "psd").bits, 16);
  assert.equal(withFileType(layered, "psd").layers, "layered");
  assert.deepEqual(withFileType(layered, "tiff"), { ...layered, fileType: "tiff", layers: "flat" });
});

test("only URXM has no Open in Photoshop choice", () => {
  const values = (type: Parameters<typeof afterChoices>[0]) => afterChoices(type).map(([after]) => after);
  assert.deepEqual(values("urxm"), ["nothing", "folder"]);
  for (const type of ["jpeg", "tiff", "psd"] as const) assert.deepEqual(values(type), ["nothing", "photoshop", "folder"]);
});

test("TIFF and URXM choose their bit depth and compression", () => {
  assert.deepEqual((["jpeg", "tiff", "psd", "urxm"] as const).filter(isTiffLike), ["tiff", "urxm"]);
});
