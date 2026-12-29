import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { leaveWithoutAsking, warnBeforeLeaving } from "./leave-warning.ts";

test("leaving the page asks first, until the warning is taken away", () => {
  const page = new EventTarget();
  const leave = () => {
    const event = new Event("beforeunload", { cancelable: true });
    page.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(leave(), false);
  const stop = warnBeforeLeaving(page);
  assert.equal(leave(), true);
  stop();
  assert.equal(leave(), false);
});

test("the page’s own leaving, such as Sign out, doesn’t ask", () => {
  const page = new EventTarget();
  const leave = () => {
    const event = new Event("beforeunload", { cancelable: true });
    page.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const stops = [warnBeforeLeaving(page), warnBeforeLeaving(page)];
  leaveWithoutAsking();
  assert.equal(leave(), false);
  for (const stop of stops) stop();
  const stop = warnBeforeLeaving(page);
  assert.equal(leave(), true, "a later upload asks again");
  stop();
});

test("Sign out takes the warning away before it leaves the page", () => {
  const shell = readFileSync(join(import.meta.dirname, "../../../components/customer-shell.tsx"), "utf8");
  assert.match(shell, /leaveWithoutAsking\(\);\s*window\.location\.replace\("\/login"\);/);
});
