import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CatalogueToolId, EngineId } from "../src/shared/catalogue.ts";
import { defaultCloudTools, parseCloudTools, type CloudTools } from "../src/shared/cloud-tools.ts";
import { DEFAULT_RETOUCH, parseRetouch, TOOL_ORDER, type RetouchSettings } from "../src/shared/retouch.ts";
import { leftOutOf, resolveSelection, selectionRequest, toolsSummary } from "../src/shared/selection.ts";

type Ticked = { id: CatalogueToolId } & Record<string, unknown>;
type Example = {
  name: string;
  selection: { v: 1; engine: EngineId; tools: Ticked[] };
  resolved: { version: number; mapping: number; engine: EngineId; tools: unknown[]; skipped: unknown[]; tasks?: unknown[]; settings?: unknown };
};
const { resolved: EXAMPLES, refused: REFUSED } = JSON.parse(readFileSync(new URL("./fixtures/selection-examples-v1.json", import.meta.url), "utf8")) as {
  resolved: Example[]; refused: (Pick<Example, "name" | "selection"> & { code: string })[];
};

/** What a photo of this app stores when these tools are ticked with these values. */
function stored(tools: Ticked[]): { retouch: RetouchSettings; cloud: CloudTools } {
  const retouch: Record<string, unknown> = structuredClone(DEFAULT_RETOUCH);
  const cloud: Record<string, unknown> = defaultCloudTools();
  for (const { id, warmth, ...values } of tools) {
    const side = (TOOL_ORDER as readonly string[]).includes(id) ? retouch : cloud;
    side[id] = { ...(side[id] as object), ...values, on: true };
    if (warmth !== undefined) cloud.dodgeBurnWarmth = warmth;
  }
  // Through the parsers, so an example the app could never store would fail here.
  return { retouch: parseRetouch(retouch), cloud: parseCloudTools(cloud) };
}
const resolve = (engine: EngineId, tools: Ticked[]) => {
  const { retouch, cloud } = stored(tools);
  return resolveSelection(retouch, cloud, engine);
};
const MARK: [number, number, number] = [0.5, 0.5, 0.01];
const ids = (resolved: { tools: { id: string }[] }) => resolved.tools.map((tool) => tool.id);

assert.ok(EXAMPLES.length > 0);
for (const example of EXAMPLES) {
  test(`the shared example resolves the same here: ${example.name}`, () => {
    const resolved = resolve(example.selection.engine, example.selection.tools);
    const wanted = example.resolved;
    assert.deepEqual(selectionRequest(resolved), { v: 1, engine: wanted.engine, tools: wanted.tools });
    assert.deepEqual([resolved.version, resolved.mapping, resolved.engine], [wanted.version, wanted.mapping, wanted.engine]);
    assert.deepEqual(resolved.skipped, wanted.skipped);
    assert.deepEqual(resolved.unavailable, []);
    assert.deepEqual(resolved.tasks, wanted.tasks);
    assert.deepEqual(resolved.settings, wanted.settings);
  });
}

test("what the server refuses because every ticked tool is skipped runs no tool here", () => {
  const empty = REFUSED.filter(({ code, selection }) => code === "empty_selection" && selection.tools.length > 0);
  assert.ok(empty.some(({ name }) => name === "only a fabric that changes nothing, our engine"));
  for (const { name, selection } of empty) {
    const resolved = resolve(selection.engine, selection.tools);
    assert.deepEqual([resolved.tools, resolved.skipped.length], [[], selection.tools.length], name);
  }
});

test("a fabric that changes nothing is skipped as set to 0, with marks or without, and the cloud still gets it", () => {
  for (const marks of [[], [MARK]]) {
    const fabric = { id: "fabric" as const, creases: 0, colour: 0, marks };
    const local = resolve("local", [{ id: "heal" }, fabric]);
    assert.deepEqual(local.skipped, [{ id: "fabric", reason: "amount_zero" }]);
    assert.deepEqual(local.settings!.fabric, DEFAULT_RETOUCH.fabric);
    assert.deepEqual(ids(resolve("retouch4me", [fabric])), ["fabric"]);
  }
});

test("heal alone on our engine turns on only heal", () => {
  const { settings, tasks, tools } = resolve("local", [{ id: "heal" }]);
  assert.deepEqual(TOOL_ORDER.filter((tool) => settings![tool].on), ["heal"]);
  assert.equal(settings!.heal.evenTone, 0);
  assert.deepEqual(tools, [{ id: "heal", amount: 100, sensitivity: 50, evenTone: 0 }]);
  assert.equal(tasks, undefined);
});

test("dodge and burn with fabric on the cloud gives exactly two tasks in vendor order", () => {
  const { tasks, settings } = resolve("retouch4me", [{ id: "dodgeBurn" }, { id: "fabric" }]);
  assert.deepEqual(tasks, [
    { Plugin: "Fabric", Scale: 0, Alpha1: 0.39, Layer: 0 },
    { Plugin: "Dodge Burn", Scale: 0, Alpha1: 1, Alpha2: 0.2, Layer: 0 },
  ]);
  assert.equal(settings, undefined);
});

test("mattifier ticked on our engine is reported unavailable and the rest still runs", () => {
  const resolved = resolve("local", [{ id: "heal" }, { id: "mattifier" }, { id: "skinTone" }]);
  assert.deepEqual(resolved.unavailable, [{ id: "mattifier", reason: "not_on_engine" }]);
  assert.deepEqual(resolved.skipped, []);
  assert.deepEqual(ids(resolved), ["heal", "skinTone"]);
  assert.deepEqual(TOOL_ORDER.filter((tool) => resolved.settings![tool].on), ["heal", "skinTone"]);
});

test("fabric without marks on our engine is skipped with no_marks", () => {
  const resolved = resolve("local", [{ id: "dodgeBurn" }, { id: "fabric" }]);
  assert.deepEqual(resolved.skipped, [{ id: "fabric", reason: "no_marks" }]);
  assert.deepEqual(ids(resolved), ["dodgeBurn"]);
  assert.equal(resolved.settings!.fabric.on, false);
  assert.equal(resolved.settings!.dodgeBurn.on, true);
});

test("fabric with marks on our engine runs with its marks", () => {
  const resolved = resolve("local", [{ id: "fabric", marks: [MARK] }]);
  assert.deepEqual(resolved.tools, [{ id: "fabric", amount: 100, creases: 60, colour: 30, marks: [MARK] }], "the server needs the marks too");
  assert.deepEqual(resolved.settings!.fabric, { on: true, amount: 100, creases: 60, colour: 30, marks: [MARK] });
});

test("fabric without marks on the cloud is sent", () => {
  const resolved = resolve("retouch4me", [{ id: "fabric" }]);
  assert.deepEqual(resolved.skipped, []);
  assert.deepEqual(resolved.tasks!.map((task) => task.Plugin), ["Fabric"]);
});

test("amount 0 is skipped", () => {
  const local = resolve("local", [{ id: "heal", amount: 0 }, { id: "volume" }]);
  assert.deepEqual(local.skipped, [{ id: "heal", reason: "amount_zero" }]);
  assert.deepEqual(ids(local), ["volume"]);
  assert.equal(local.settings!.heal.on, false);
  const cloud = resolve("retouch4me", [{ id: "whiteTeeth", amount: 0 }]);
  assert.deepEqual([cloud.tools, cloud.tasks, cloud.skipped], [[], [], [{ id: "whiteTeeth", reason: "amount_zero" }]]);
});

test("nothing ticked gives an empty tools list", () => {
  const local = resolve("local", []);
  assert.deepEqual([local.tools, local.skipped, local.unavailable], [[], [], []]);
  assert.deepEqual(local.settings, DEFAULT_RETOUCH);
  assert.deepEqual(resolve("retouch4me", []).tasks, []);
});

test("an amount our engine allows but the cloud does not is sent as the cloud's most", () => {
  const { retouch, cloud } = stored([{ id: "heal", amount: 150 }]);
  assert.deepEqual(resolveSelection(retouch, cloud, "retouch4me").tools, [{ id: "heal", amount: 100 }]);
  assert.equal(resolveSelection(retouch, cloud, "local").settings!.heal.amount, 150);
});

test("Eye Brilliance has its own amount on the cloud once one is set, and our engine keeps the photo's", () => {
  const { retouch, cloud } = stored([{ id: "eyeBrilliance", amount: 60 }]);
  assert.deepEqual(resolveSelection(retouch, cloud, "retouch4me").tools, [{ id: "eyeBrilliance", amount: 60 }]);
  const own = { ...cloud, eyeBrillianceAmount: 150 };
  assert.equal(resolveSelection(retouch, own, "retouch4me").tasks![0]!.Alpha1, 1.5);
  assert.equal(resolveSelection(retouch, own, "local").settings!.eyeBrilliance.amount, 60);
  assert.deepEqual(resolveSelection(retouch, { ...cloud, eyeBrillianceAmount: 0 }, "retouch4me").skipped, [{ id: "eyeBrilliance", reason: "amount_zero" }]);
});

test("a half in Alpha1 rounds up in whole numbers, as on the server", () => {
  const alpha = (tool: Ticked) => resolve("retouch4me", [tool]).tasks![0]!.Alpha1;
  assert.equal(alpha({ id: "mattifier", amount: 10 }), 0.05); // 4.5 hundredths
  assert.equal(alpha({ id: "mattifier", amount: 150 }), 0.68); // 67.5 hundredths
  assert.equal(alpha({ id: "fabric", amount: 50 }), 0.2); // 19.5 hundredths
});

test("the resolver keeps hand spots and marks, changes neither input, and shares nothing with them", () => {
  const { retouch, cloud } = stored([{ id: "heal", hand: [MARK] }, { id: "fabric", marks: [MARK] }]);
  const before = structuredClone({ retouch, cloud });
  const { settings } = resolveSelection(retouch, cloud, "local");
  assert.deepEqual(settings, retouch);
  settings!.heal.hand.push(MARK);
  assert.deepEqual({ retouch, cloud }, before);
});

test("leftOutOf counts the photos on which a ticked tool does nothing, by tool and reason", () => {
  const photos = [
    resolve("local", [{ id: "heal", amount: 0 }, { id: "fabric" }, { id: "mattifier" }]),
    resolve("local", [{ id: "fabric" }, { id: "dodgeBurn" }]),
    resolve("local", [{ id: "fabric", marks: [MARK] }]),
  ];
  assert.deepEqual(leftOutOf(photos), [
    { id: "heal", reason: "amount_zero", photos: 1 }, { id: "mattifier", reason: "not_on_engine", photos: 1 }, { id: "fabric", reason: "no_marks", photos: 2 },
  ]);
  assert.deepEqual(leftOutOf([resolve("local", [{ id: "heal" }])]), []);
});

test("toolsSummary names the tools that will run, in catalogue order", () => {
  assert.equal(toolsSummary(resolve("local", [{ id: "dodgeBurn" }, { id: "heal" }, { id: "fabric" }])), "Heal, Dodge & Burn");
  assert.equal(toolsSummary(resolve("local", [])), "");
});
