import assert from "node:assert/strict";
import { test } from "node:test";
import type { Licence } from "../licences/licence-data.ts";
import { licenceSummary } from "./dashboard-words.ts";

const place = (n: number, used: boolean) => ({ place: n, computer: used ? { id: `c${n}`, name: "PC", os: "windows" as const, lastSeenAt: null } : null, startedAt: null, activatedAt: null, licenceUntil: null, offlineReserved: 0 });
const licence = (over: Partial<Licence>): Licence => ({ id: "l", kind: "full", status: "active", places: [], cooldownUntil: null, devicesUsed: 0, devicesTotal: 0, ...over });

test("licenceSummary says none when there is no active licence", () => {
  assert.deepEqual(licenceSummary([]), { kind: "none", text: "You don’t have a licence yet." });
  assert.equal(licenceSummary([licence({ status: "ended" })]).kind, "none");
});

test("licenceSummary describes a trial", () => {
  assert.deepEqual(licenceSummary([licence({ kind: "trial", places: [place(1, false)] })]), { kind: "trial", text: "Free trial on 1 computer" });
});

test("licenceSummary counts places in use on full licences", () => {
  const result = licenceSummary([
    licence({ places: [place(1, true), place(2, false)] }),
    licence({ id: "m", places: [place(1, true), place(2, true), place(3, false)] }),
    licence({ id: "t", kind: "trial", places: [place(1, true)] }),
  ]);
  assert.deepEqual(result, { kind: "full", text: "3 of 5 computer places in use" });
});
