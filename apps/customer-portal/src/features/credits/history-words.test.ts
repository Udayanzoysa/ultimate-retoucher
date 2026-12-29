import assert from "node:assert/strict";
import test from "node:test";
import { historyLine } from "./history-words.ts";

const entry = (kind: string, balanceDelta: number, extra: Partial<{ amount: number; reservedDelta: number }> = {}) => ({
  id: "t1", kind, amount: Math.abs(balanceDelta), balanceDelta, reservedDelta: 0, availableAfter: 10, createdAt: "2026-12-19T10:00:00Z", sourceId: null, ...extra,
});

test("historyLine names every kind", () => {
  const titles: [string, number, string][] = [
    ["order", 150, "Bought credits"],
    ["top_up", 50, "Bought credits (bank slip)"],
    ["trial", 5, "Free trial credits"],
    ["staff_grant", 20, "Credits added by Ultimate Retoucher"],
    ["adjustment", 10, "Credits added by support"],
    ["adjustment", -10, "Credits removed by support"],
    ["refund", -150, "Credits taken back after a refund"],
    ["app_hold", -1, "Set aside for an app export"],
    ["app_export", 0, "App export"],
    ["app_release", 1, "Returned: app export not finished"],
    ["studio_hold", -1, "Set aside for a Studio edit"],
    ["studio_charge", 0, "Studio edit"],
    ["studio_release", 1, "Returned: Studio edit not finished"],
    ["offline_hold", -20, "Set aside for offline exports"],
    ["offline_release", 17, "Returned: offline credits not used"],
    ["something_new", 1, "Credit change"],
  ];
  for (const [kind, delta, title] of titles) assert.equal(historyLine(entry(kind, delta, kind.endsWith("export") || kind === "studio_charge" ? { amount: 1, reservedDelta: -1 } : {})).title, title, `${kind} ${delta}`);
});

test("historyLine shows signed changes", () => {
  assert.equal(historyLine(entry("order", 150)).change, "+150");
  assert.equal(historyLine(entry("app_hold", -1)).change, "−1");
  assert.equal(historyLine(entry("app_export", 0, { amount: 1, reservedDelta: -1 })).change, "1 used");
  assert.equal(historyLine(entry("studio_charge", 0, { amount: 3, reservedDelta: -3 })).change, "3 used");
  assert.equal(historyLine(entry("order", 1250)).change, "+1,250");
  assert.equal(historyLine(entry("studio_hold", 0)).change, "0");
});
