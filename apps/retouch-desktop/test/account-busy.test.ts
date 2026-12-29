import assert from "node:assert/strict";
import { test } from "node:test";
import { accountBusy } from "../src/renderer/account-busy.ts";

test("the flag tells its subscribers and survives a subscriber leaving", () => {
  let heard = 0;
  const stop = accountBusy.subscribe(() => { heard += 1; });
  assert.equal(accountBusy.get(), false);
  accountBusy.set(true);
  accountBusy.set(true);
  assert.equal(accountBusy.get(), true);
  assert.equal(heard, 1);
  stop();
  assert.equal(accountBusy.get(), true);
  let later = 0;
  const again = accountBusy.subscribe(() => { later += 1; });
  accountBusy.set(false);
  assert.equal(accountBusy.get(), false);
  assert.equal(heard, 1);
  assert.equal(later, 1);
  again();
});
