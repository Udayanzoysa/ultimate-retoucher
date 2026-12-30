import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  CUSTOM_CREDIT_PRESETS,
  calculateCustomPack,
  compareResultCards,
  creditPackages,
  faqEntries,
  freeAccessItems,
  heroContent,
  liveToolPresets,
  partnerLabs,
  studioTestimonials,
} from "./catalog-data.ts";

test("homepage catalog contains Stitch Landing Page data and zero legacy Founders copy", () => {
  const dir = import.meta.dirname;
  for (const file of [
    "catalog-data.ts",
    "HeroShowcase.tsx",
    "FreeAccessShowcase.tsx",
    "ResultsShowcase.tsx",
    "LiveToolSection.tsx",
    "PricingSection.tsx",
    "PartnersAndTestimonials.tsx",
    "FaqAccordion.tsx",
  ]) {
    const text = readFileSync(join(dir, file), "utf8");
    assert.equal(/Founders/.test(text), false, `${file} must not mention Founders`);
  }

  assert.equal(heroContent.primaryCta.href, "/register");
  assert.equal(heroContent.secondaryCta.href, "/portrait-volume");
  assert.equal(freeAccessItems.length, 4);
  assert.equal(compareResultCards.length, 4);
  assert.equal(liveToolPresets.length, 3);
  assert.equal(creditPackages.length, 3);
  assert.equal(partnerLabs.length, 4);
  assert.equal(studioTestimonials.length, 3);
  assert.equal(faqEntries.length, 4);
  assert.deepEqual(CUSTOM_CREDIT_PRESETS, [50, 150, 850, 1000]);

  assert.deepEqual(calculateCustomPack(50), {
    credits: 50,
    tierLabel: "Custom Lite",
    rateLkr: 35,
    totalLkr: 1750,
  });
  assert.deepEqual(calculateCustomPack(850), {
    credits: 850,
    tierLabel: "Custom Pro",
    rateLkr: 26,
    totalLkr: 22100,
  });
  assert.deepEqual(calculateCustomPack(1000), {
    credits: 1000,
    tierLabel: "Custom Pro",
    rateLkr: 26,
    totalLkr: 26000,
  });
});
