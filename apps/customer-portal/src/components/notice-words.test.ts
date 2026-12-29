import assert from "node:assert/strict";
import { test } from "node:test";
import { focusAfterDismiss, noticesToShow, type Notice } from "./notice-words.ts";

function notice(id: string, level: Notice["level"], publishedAt: string): Notice {
  return { id, title: id, body: "", level, startsAt: null, endsAt: null, publishedAt };
}

test("noticesToShow puts warnings first and drops dismissed ones", () => {
  const list = [
    notice("old-info", "info", "2026-12-01T00:00:00Z"),
    notice("new-info", "info", "2026-12-10T00:00:00Z"),
    notice("old-warning", "warning", "2026-12-02T00:00:00Z"),
    notice("new-warning", "warning", "2026-12-09T00:00:00Z"),
    notice("gone", "warning", "2026-12-11T00:00:00Z"),
  ];
  const shown = noticesToShow(list, new Set(["gone"])).map((item) => item.id);
  assert.deepEqual(shown, ["new-warning", "old-warning", "new-info", "old-info"]);
});

test("focusAfterDismiss picks the next notice, else the previous, else the heading", () => {
  assert.equal(focusAfterDismiss(["a", "b", "c"], "b"), "c");
  assert.equal(focusAfterDismiss(["a", "b", "c"], "a"), "b");
  assert.equal(focusAfterDismiss(["a", "b", "c"], "c"), "b");
  assert.equal(focusAfterDismiss(["a"], "a"), null);
  assert.equal(focusAfterDismiss(["a", "b"], "missing"), null);
});
