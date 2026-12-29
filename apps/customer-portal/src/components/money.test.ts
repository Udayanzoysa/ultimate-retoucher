import assert from "node:assert/strict";
import test from "node:test";
import { decimalLabel, moneyLabel, toMinor } from "./money.ts";

test("toMinor reads decimal strings as whole cents", () => {
  assert.equal(toMinor("17900.50"), 1790050);
  assert.equal(toMinor("6900.00"), 690000);
  assert.equal(toMinor("6900"), 690000);
  assert.equal(toMinor("0.05"), 5);
  assert.equal(toMinor("1.5"), 150);
  assert.equal(toMinor("-12.30"), -1230);
  assert.equal(toMinor("0"), 0);
});
test("toMinor never goes through floating point", () => {
  assert.equal(toMinor("0.29"), 29);
  assert.equal(toMinor("1.15"), 115);
  assert.equal(toMinor("1234567890.99"), 123456789099);
});
test("toMinor refuses text that is not an amount", () => {
  for (const bad of ["", "abc", "1.234", "1,000.00", "1e3", " 5", "5."]) assert.throws(() => toMinor(bad), RangeError, bad);
});
test("moneyLabel hides cents only when there are none", () => {
  assert.equal(moneyLabel(690000), "LKR 6,900");
  assert.equal(moneyLabel(1790050), "LKR 17,900.50");
  assert.equal(moneyLabel(5), "LKR 0.05");
  assert.equal(moneyLabel(0), "LKR 0");
  assert.equal(moneyLabel(123456789000), "LKR 1,234,567,890");
  assert.equal(moneyLabel(-1230), "-LKR 12.30");
});
test("decimalLabel writes cents back as the API’s decimal string", () => {
  assert.equal(decimalLabel(1770050), "17700.50");
  assert.equal(decimalLabel(690000), "6900.00");
  assert.equal(decimalLabel(5), "0.05");
});
