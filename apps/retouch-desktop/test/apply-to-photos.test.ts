import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyToPhotos } from "../src/main/apply-to-photos.ts";
import { RetouchError } from "../src/main/errors.ts";
import { MOST_ITEMS } from "../src/main/ipc-args.ts";
import { Library } from "../src/main/library.ts";
import type { Question } from "../src/main/questions.ts";
import { defaultCloudTools, readCloudTools, type CloudTools } from "../src/shared/cloud-tools.ts";
import { DEFAULT_RETOUCH, readRetouch, type RetouchSettings } from "../src/shared/retouch.ts";
import { resolveSelection } from "../src/shared/selection.ts";

type World = { library: Library; add: (name: string, status?: "ready" | "reading" | "missing" | "refused") => string };

async function withPhotos(run: (world: World) => void | Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "ur-apply-"));
  const library = new Library(join(dir, "sessions.sqlite"));
  try {
    const session = library.addSession("S", "folder").id;
    await run({
      library,
      add: (name, status = "ready") => {
        const { id } = library.addPhoto(session, `C:/p/${name}`, name);
        library.updatePhoto(id, { status });
        return id;
      },
    });
  } finally {
    library.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The open photo: every kind of value away from its default, with its own spots, marks and mask. */
const SOURCE: RetouchSettings = {
  v: 2,
  heal: { on: true, amount: 80, sensitivity: 40, evenTone: 10, hand: [[0.1, 0.1, 0.01]] },
  skinTone: { on: false, amount: 70 },
  dodgeBurn: { on: true, amount: 120 },
  volume: { on: true, amount: 90, framing: "full", mask: "aaaaaaaaaaaaaaaa" },
  fabric: { on: true, amount: 60, creases: 20, colour: 10, marks: [[0.2, 0.2, 0.02]] },
  eyeVessels: { on: true, amount: 30 },
  eyeBrilliance: { on: false, amount: 40 },
};
const CLOUD: CloudTools = { ...defaultCloudTools(), mattifier: { on: true, amount: 150 }, dodgeBurnWarmth: 35 };
const plain: RetouchSettings = { ...SOURCE, heal: { ...SOURCE.heal, hand: [] }, volume: { ...SOURCE.volume, mask: null }, fabric: { ...SOURCE.fabric, marks: [] } };
const settingsOf = (library: Library, id: string) => library.photo(id)!.settings;
const retouchOf = (library: Library, id: string) => readRetouch(settingsOf(library, id).retouch).settings;

function source({ library, add }: World): string {
  const id = add("open.jpg");
  library.setRetouch(id, SOURCE);
  library.setCloudTools(id, CLOUD);
  return id;
}

const invalid = (error: unknown) => error instanceof RetouchError && error.code === "invalid";

test("copies ticks and amounts to every target", () => withPhotos((world) => {
  const { library, add } = world;
  const from = source(world);
  const targets = [add("a.jpg"), add("b.jpg"), add("c.jpg")];
  library.setSkinMask(targets[0]!, { coverage: "face", sensitivity: 5, edgeRefine: false });
  assert.equal(library.applySelection(from, targets), 3);
  for (const id of targets) {
    assert.deepEqual(retouchOf(library, id), plain);
    assert.deepEqual(readCloudTools(settingsOf(library, id).cloudTools), CLOUD);
  }
  assert.deepEqual(settingsOf(library, targets[0]!).skinMask, { coverage: "face", sensitivity: 5, edgeRefine: false }, "other settings stay");
  assert.deepEqual(retouchOf(library, from), SOURCE, "the open photo stays");
}));

test("keeps each target's own hand spots, marks and mask", () => withPhotos((world) => {
  const { library, add } = world;
  const from = source(world);
  const target = add("a.jpg");
  const own: RetouchSettings = {
    ...structuredClone(DEFAULT_RETOUCH),
    heal: { ...DEFAULT_RETOUCH.heal, evenTone: 50, hand: [[0.7, 0.7, 0.03], [0.8, 0.8, 0.03]] },
    volume: { ...DEFAULT_RETOUCH.volume, mask: "bbbbbbbbbbbbbbbb" },
    fabric: { ...DEFAULT_RETOUCH.fabric, marks: [[0.9, 0.9, 0.04]] },
  };
  library.setRetouch(target, own);
  library.applySelection(from, [target]);
  assert.deepEqual(retouchOf(library, target), {
    ...SOURCE,
    heal: { ...SOURCE.heal, hand: own.heal.hand },
    volume: { ...SOURCE.volume, mask: own.volume.mask },
    fabric: { ...SOURCE.fabric, marks: own.fabric.marks },
  });
}));

test("skips photos that are not ready", () => withPhotos((world) => {
  const { library, add } = world;
  const from = source(world);
  const ready = add("a.jpg");
  const others = [add("b.jpg", "reading"), add("c.jpg", "missing"), add("d.jpg", "refused")];
  assert.equal(library.applySelection(from, [...others, ready]), 1);
  for (const id of others) assert.deepEqual(settingsOf(library, id), {});
  assert.equal(library.applySelection(from, [from]), 0, "the open photo itself is not a target");
}));

test("skips photos whose settings a newer version of the app wrote", () => withPhotos((world) => {
  const { library, add } = world;
  const from = source(world);
  const newer = add("a.jpg");
  const settings = { retouch: { v: 3, heal: { on: true, spots: 9 } } };
  library.updatePhoto(newer, { settings });
  assert.equal(library.applySelection(from, [newer]), 0);
  assert.deepEqual(settingsOf(library, newer), settings);
}));

test("skips photos whose cloud tools a newer version of the app wrote", () => withPhotos(async (world) => {
  const { library, add } = world;
  const from = source(world);
  const newer = add("a.jpg");
  const settings = { cloudTools: { v: 2, mattifier: { on: true, strength: 9 } } };
  library.updatePhoto(newer, { settings });
  assert.equal(library.applySelection(from, [newer]), 0);
  assert.deepEqual(settingsOf(library, newer), settings);
  await assert.rejects(call(library).run(from, [newer]), { code: "nothing_ready" });
}));

test("refuses to apply the tools of a photo a newer version of the app wrote: here they would all be off", () => withPhotos(async (world) => {
  const { library, add } = world;
  const target = add("a.jpg");
  library.setRetouch(target, SOURCE);
  for (const settings of [{ retouch: { v: 3, heal: { on: true, spots: 9 } } }, { retouch: SOURCE, cloudTools: { v: 2 } }]) {
    const from = add("open.jpg");
    library.updatePhoto(from, { settings });
    const { asked, run } = call(library);
    await assert.rejects(run(from, [target]), {
      code: "newer_settings",
      message: "This photo’s tools were set in a newer version of Ultimate Retoucher, so they can’t be applied to other photos here. Update the app first.",
    });
    assert.equal(asked.length, 0);
  }
  assert.deepEqual(retouchOf(library, target), SOURCE);
}));

test("is one transaction: a broken target id changes nothing", () => withPhotos((world) => {
  const { library, add } = world;
  const from = source(world);
  const [a, b] = [add("a.jpg"), add("b.jpg")];
  assert.throws(() => library.applySelection(from, [a, randomUUID(), b]), invalid);
  assert.throws(() => library.applySelection(randomUUID(), [a, b]), invalid);
  for (const id of [a, b]) assert.deepEqual(settingsOf(library, id), {});
  assert.equal(library.applySelection(from, [a, b]), 2, "and the library works on");
}));

/** The bridge call with a licence that is valid or not, and a customer who says yes or no. */
function call(library: Library, { licensed = true, yes = true } = {}) {
  const asked: Question[] = [];
  const run = (from: unknown, to: unknown) => applyToPhotos({
    library,
    requireValid: () => { if (!licensed) throw new RetouchError("licence", "no licence"); },
    agrees: async (question) => { asked.push(question); return yes; },
  }, from, to);
  return { asked, run };
}

test("refuses more than MOST_ITEMS ids", () => withPhotos(async (world) => {
  const { library } = world;
  const from = source(world);
  const { asked, run } = call(library);
  await assert.rejects(run(from, Array.from({ length: MOST_ITEMS + 1 }, () => randomUUID())), invalid);
  assert.equal(asked.length, 0);
}));

test("refuses bad arguments before it asks", () => withPhotos(async (world) => {
  const { library, add } = world;
  const from = source(world);
  const a = add("a.jpg");
  const { asked, run } = call(library);
  for (const [one, many] of [[null, [a]], ["x", [a]], [randomUUID(), [a]], [from, []], [from, a], [from, [a, a]], [from, ["x"]], [from, [a, randomUUID()]]]) {
    await assert.rejects(run(one, many), invalid);
  }
  assert.equal(asked.length, 0);
  assert.deepEqual(settingsOf(library, a), {});
}));

test("a Fabric that was applied to a photo without marks is skipped there with the resolver's reason", () => withPhotos((world) => {
  const { library, add } = world;
  const from = add("open.jpg");
  const target = add("a.jpg");
  const reason = (fabric: Partial<RetouchSettings["fabric"]>) => {
    library.setRetouch(from, { ...SOURCE, fabric: { ...SOURCE.fabric, ...fabric } });
    library.applySelection(from, [target]);
    return resolveSelection(retouchOf(library, target), defaultCloudTools(), "local").skipped;
  };
  assert.deepEqual(reason({}), [{ id: "fabric", reason: "no_marks" }]);
  assert.deepEqual(reason({ creases: 0, colour: 0 }), [{ id: "fabric", reason: "amount_zero" }]);
  assert.deepEqual(reason({ amount: 0 }), [{ id: "fabric", reason: "amount_zero" }]);
}));

test("asks once, for the photos that will change, and No changes nothing", () => withPhotos(async (world) => {
  const { library, add } = world;
  const from = source(world);
  const targets = [add("a.jpg"), add("b.jpg"), add("c.jpg", "missing")];
  const no = call(library, { yes: false });
  assert.deepEqual(await no.run(from, targets), { changed: 0 });
  assert.deepEqual(settingsOf(library, targets[0]!), {});
  assert.deepEqual(no.asked.map((q) => q.message), ["Apply these tools to 2 photos? Their own spots, marks and masks are kept."]);
  const yes = call(library);
  assert.deepEqual(await yes.run(from, targets), { changed: 2 });
  assert.equal(yes.asked.length, 1);
}));

test("with no photo to change it says so and asks nothing", () => withPhotos(async (world) => {
  const { library, add } = world;
  const from = source(world);
  const { asked, run } = call(library);
  await assert.rejects(run(from, [add("a.jpg", "missing")]), (error) => error instanceof RetouchError && error.code === "nothing_ready");
  assert.equal(asked.length, 0);
}));

test("without a licence no tool is turned on, but tools can be changed or turned off", () => withPhotos(async (world) => {
  const { library, add } = world;
  const from = source(world);
  const [off, on] = [add("a.jpg"), add("b.jpg")];
  library.setRetouch(on, { ...SOURCE, heal: { ...SOURCE.heal, amount: 5 } });
  library.setCloudTools(on, CLOUD);
  const { asked, run } = call(library, { licensed: false });
  await assert.rejects(run(from, [on, off]), (error) => error instanceof RetouchError && error.code === "licence");
  assert.equal(asked.length, 0);
  assert.deepEqual(settingsOf(library, off), {});
  assert.deepEqual(await run(from, [on]), { changed: 1 });
  assert.equal(retouchOf(library, on).heal.amount, 80);

  // A cloud tool that would be turned on counts too.
  library.setCloudTools(on, defaultCloudTools());
  await assert.rejects(run(from, [on]), (error) => error instanceof RetouchError && error.code === "licence");
}));
