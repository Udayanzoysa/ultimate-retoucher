import assert from "node:assert/strict";
import { test } from "node:test";
import { creditLines, editingRates } from "./credit-words.ts";

test("creditLines shows Available, and Reserved for offline use only when above 0", () => {
  assert.deepEqual(creditLines({ available: 112, reservedOffline: 20 }), [
    { label: "Available", value: "112" }, { label: "Reserved for offline use", value: "20" },
  ]);
  assert.deepEqual(creditLines({ available: 1250, reservedOffline: 0 }), [{ label: "Available", value: "1,250" }]);
  assert.deepEqual(creditLines({ available: 0 }), [{ label: "Available", value: "0" }]);
});

test("editing rates leave out the operation a quote prices, and write 0 as No charge", () => {
  const operation = (code: string, name: string, creditCost: number) => ({ id: code, code, name, creditCost });
  assert.deepEqual(editingRates([
    operation("DODGE_BURN", "Dodge & Burn", 1), operation("RETOUCH_SELECTION", "Retouch", 0),
    operation("MANUAL_ADJUSTMENTS", "Manual", 0), operation("SPOT_HEALING", "Spot Heal", 0),
  ]), [
    { id: "DODGE_BURN", name: "Dodge & Burn", price: "1 credit" }, { id: "SPOT_HEALING", name: "Spot Heal", price: "No charge" },
    { id: "MANUAL_ADJUSTMENTS", name: "Manual adjustments", price: "No charge" },
  ]);
});
