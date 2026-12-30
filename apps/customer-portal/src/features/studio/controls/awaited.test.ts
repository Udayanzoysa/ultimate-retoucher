import assert from "node:assert/strict";
import test from "node:test";
import { MutationObserver, onlineManager, QueryClient } from "@tanstack/react-query";
import { isAwaited } from "./awaited.ts";

/** A page that asks for a price the way the three pages do. React draws nothing here, as in the moment after a press. */
function openPage(client: QueryClient, id: string) {
  const key = ["price", id];
  const asked: { comes: () => void; fails: () => void }[] = [];
  const pricing = new MutationObserver(client, {
    mutationKey: key,
    mutationFn: () => new Promise<void>((resolve, reject) => { asked.push({ comes: resolve, fails: () => reject(new Error("No price")) }); }),
  });
  const leave = pricing.subscribe(() => {});
  return { asked, leave, awaited: () => isAwaited(client, key), press() { if (!isAwaited(client, key)) pricing.mutate().catch(() => {}); } };
}
/** Until everything that needs no more time has run. */
const settled = () => new Promise((done) => { setImmediate(done); });

test("a second press at once asks for no second price", async () => {
  const page = openPage(new QueryClient(), "a");
  page.press();
  page.press();
  await settled();
  page.press();
  assert.equal(page.asked.length, 1);
});

test("as soon as the answer is in, a price or none, the next press asks again", async () => {
  const page = openPage(new QueryClient(), "a");
  for (const answer of ["fails", "fails", "comes", "fails"] as const) {
    const before = page.asked.length;
    page.press();
    await settled();
    assert.equal(page.asked.length, before + 1);
    page.asked[before][answer]();
    await settled();
    assert.equal(page.awaited(), false);
  }
});

test("a page left before the answer holds up no other page, and nothing stays behind", async () => {
  const client = new QueryClient();
  const left = openPage(client, "a");
  left.press();
  await settled();
  left.leave();
  const next = openPage(client, "b");
  next.press();
  await settled();
  assert.equal(next.asked.length, 1);
  left.asked[0].fails();
  await settled();
  assert.deepEqual([left.awaited(), next.awaited()], [false, true]);
});

test("without a connection the price is awaited until it can be asked for and answered", async (t) => {
  t.after(() => onlineManager.setOnline(true));
  const client = new QueryClient();
  const page = openPage(client, "a");
  onlineManager.setOnline(false);
  page.press();
  await settled();
  page.press();
  assert.deepEqual([page.asked.length, page.awaited()], [0, true]);
  onlineManager.setOnline(true);
  void client.resumePausedMutations();
  await settled();
  assert.equal(page.asked.length, 1);
  page.asked[0].fails();
  await settled();
  assert.equal(page.awaited(), false);
});
