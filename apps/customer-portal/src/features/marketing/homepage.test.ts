import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ecosystemCards, heroData, homepageFaqs, homepageTools, planHighlights, verifiedPair } from "./catalog-data.ts";

test("homepage catalog contains Ultimate Retoucher data and zero legacy Founders copy", () => {
  const dir = import.meta.dirname;
  for (const file of ["catalog-data.ts", "HeroShowcase.tsx", "RecipePlayground.tsx", "ToolShowcase.tsx", "EcosystemSection.tsx", "PlansAndFaq.tsx"]) {
    const text = readFileSync(join(dir, file), "utf8");
    assert.equal(/Founders/.test(text), false, `${file} must not mention Founders`);
  }
  assert.equal(heroData.primaryCta.href, "/register");
  assert.equal(heroData.secondaryCta.href, "/portrait-volume");
  assert.equal(verifiedPair.original, "/before-after/original.webp");
  assert.equal(verifiedPair.result, "/before-after/result.webp");
  assert.equal(homepageTools.length, 7);
  assert.equal(ecosystemCards.length, 2);
  assert.ok(planHighlights.length >= 3);
  assert.ok(homepageFaqs.length >= 4);
});
