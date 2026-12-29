import assert from "node:assert/strict";

/**
 * Waits until the condition holds, for 10 seconds at most. React draws in its own time, in more turns on a busy computer,
 * so no fixed number of turns is right. Timers may be mocked meanwhile: only `setImmediate` and the clock are used.
 */
export async function until(condition: () => boolean, what = "what the test waits for"): Promise<void> {
  for (const end = Date.now() + 10_000; !condition() && Date.now() < end;) await new Promise((resolve) => { setImmediate(resolve); });
  assert.ok(condition(), `after 10 seconds there is still not: ${what}`);
}
