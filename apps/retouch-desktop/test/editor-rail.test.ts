import assert from "node:assert/strict";
import { test } from "node:test";
import { markupOf, tagWith } from "./markup.ts";

const render = await markupOf("src/renderer/editor-rail.tsx", "EditorRail");
const onSelect = () => undefined;

test("the rail exposes the selected tool and hover labels without toggling any effect", () => {
  const html = render({ active: "heal", hasRaw: true, premium: false, onSelect });
  assert.match(tagWith(html, 'aria-label="Camera RAW"'), /aria-pressed="false"/);
  assert.match(tagWith(html, 'aria-label="Heal"'), /aria-pressed="true"/);
  assert.match(html, /<span aria-hidden="true">Heal<\/span>/);
  assert.match(html, /aria-label="Dodge &amp; Burn"/);
  assert.match(html, /aria-label="Skin Mask"/);
  assert.doesNotMatch(html, /aria-label="Mattifier"/);
});

test("Premium exposes its tools and hides the local mask and ineligible RAW control", () => {
  const html = render({ active: "mattifier", hasRaw: false, premium: true, onSelect });
  assert.match(tagWith(html, 'aria-label="Mattifier"'), /aria-pressed="true"/);
  assert.doesNotMatch(html, /aria-label="(?:Skin Mask|Camera RAW)"/);
});
