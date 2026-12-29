import assert from "node:assert/strict";
import { test } from "node:test";
import { checkFiles, checkPick, joinFiles, pickNotes } from "./file-check.ts";

const file = (name: string, size = 10_000_000, type = "image/jpeg") => ({ name, size, type });

test("JPEG, PNG and WebP photos up to 64 MB are taken", () => {
  const files = [file("a.jpg"), file("b.JPEG"), file("c.png", 64 * 1024 * 1024), file("d.webp")];
  assert.deepEqual(checkFiles(files, 2_000), { ok: [0, 1, 2, 3], refused: [] });
});

test("Camera RAW is refused with where to go", () => {
  assert.deepEqual(checkFiles([file("a.CR3", 30_000_000, ""), file("b.jpg")], 2_000), {
    ok: [1],
    refused: [{ index: 0, reason: "Camera RAW photos are not part of batches yet. Develop them in the Studio first." }],
  });
});

test("other files, empty files and files over 64 MB are refused with the reason", () => {
  const { ok, refused } = checkFiles([file("notes.txt"), file("empty.jpg", 0), file("huge.jpg", 64 * 1024 * 1024 + 1)], 2_000);
  assert.deepEqual(ok, []);
  assert.deepEqual(refused.map((entry) => entry.reason), [
    "Not a JPEG, PNG or WebP photo.", "This file is empty.", "Larger than 64 MB.",
  ]);
});

test("photos over the limit are refused and the limit is named", () => {
  const files = [file("notes.txt"), ...Array.from({ length: 2_002 }, (_, index) => file(`${index}.jpg`))];
  const { ok, refused } = checkFiles(files, 2_000);
  assert.equal(ok.length, 2_000);
  assert.equal(ok[0], 1, "a refused file takes no place");
  assert.deepEqual(refused.slice(1), [
    { index: 2_001, reason: "A batch holds up to 2,000 photos." }, { index: 2_002, reason: "A batch holds up to 2,000 photos." },
  ]);
});

test("the same file picked again is taken once", () => {
  const photo = (name: string, lastModified: number) => ({ ...file(name), lastModified });
  const known = [photo("a.jpg", 1), photo("b.jpg", 1)];
  assert.deepEqual(joinFiles(known, [photo("b.jpg", 1), photo("b.jpg", 2), photo("c.jpg", 1)]).map((entry) => `${entry.name}:${entry.lastModified}`),
    ["a.jpg:1", "b.jpg:1", "b.jpg:2", "c.jpg:1"]);
});

const pick = (...names: string[]) => names.map((name) => ({ name, size: 1, type: "image/jpeg" }));

test("a pick is checked against the room left in the batch", () => {
  assert.deepEqual(checkPick(pick("a.jpg", "b.jpg", "c.txt"), { limit: 2000, total: 1998 }), {
    add: [0, 1], refused: [{ index: 2, reason: "Not a JPEG, PNG or WebP photo." }],
    line: "Adding 2 photos. Photos already in the batch are not added twice.", problem: "",
  });
  assert.deepEqual(checkPick(pick("a.jpg", "b.jpg", "c.jpg"), { limit: 2000, total: 1998 }), {
    add: [], refused: [], line: "",
    problem: "This batch has room for 2 more photos and you picked 3, so nothing was uploaded. Pick 2 photos or fewer.",
  });
  assert.equal(checkPick(pick("a.jpg", "b.jpg"), { limit: 10, total: 9 }).problem,
    "This batch has room for 1 more photo and you picked 2, so nothing was uploaded. Pick 1 photo or fewer.");
  assert.equal(checkPick(pick("a.jpg"), { limit: 10, total: 10 }).problem, "This batch is full, so nothing was uploaded.");
  assert.equal(checkPick(pick("a.jpg"), { limit: Infinity, total: 10 }).add.length, 1);
});

test("a pick with nothing that can go in a batch adds nothing and says no number", () => {
  const checked = checkPick(pick("c.txt"), { limit: 10, total: 0 });
  assert.deepEqual([checked.add, checked.line, checked.problem], [[], "", ""]);
});

const many = (count: number) => pick(...Array.from({ length: count }, (_, index) => `${index}.jpg`));

test("while photos are missing, the same files picked again are checked against the batch’s whole limit", () => {
  // The server answers `existing` for the photos it has and refuses only what is past the limit.
  for (const [chosen, total] of [[2_000, 300], [1_200, 900]]) {
    const checked = checkPick(many(chosen), { limit: 2_000, total, missing: true });
    assert.deepEqual([checked.add.length, checked.problem], [chosen, ""], `${chosen} chosen with ${total} in`);
  }
  assert.deepEqual(checkPick(many(2_001), { limit: 2_000, total: 300, missing: true }).problem,
    "A batch holds up to 2,000 photos and you picked 2,001, so nothing was uploaded. Pick 2,000 photos or fewer.");
});

test("a pick for a complete batch is still checked against the room left", () => {
  const checked = checkPick(many(1_200), { limit: 2_000, total: 900, missing: false });
  assert.deepEqual([checked.add.length, checked.problem],
    [0, "This batch has room for 1,100 more photos and you picked 1,200, so nothing was uploaded. Pick 1,100 photos or fewer."]);
});

test("the lines about a pick go when they are out of date", () => {
  const picked = { line: "Adding 5 photos. Photos already in the batch are not added twice.", problem: "" };
  assert.equal(pickNotes(picked, { running: true, asking: false }), picked, "the photos are still being added");
  assert.deepEqual(pickNotes(picked, { running: false, asking: false }), { line: "", problem: "" }, "the adding is done");
  const refusal = { line: "", problem: "This batch is full, so nothing was uploaded." };
  assert.equal(pickNotes(refusal, { running: false, asking: true }), refusal, "the page still asks for photos");
  assert.deepEqual(pickNotes(refusal, { running: false, asking: false }), { line: "", problem: "" }, "no photos are asked for");
});
