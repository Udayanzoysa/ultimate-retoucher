import assert from "node:assert/strict";
import { test } from "node:test";
import type { EditingJob } from "../api.ts";
import { cloudGate, type Capabilities, type EngineId } from "../engine/capabilities.ts";
import { engineChoice } from "../engine/engine-choice.ts";
import { draftFromJob, emptyDraft, selectionRequest, setEngine, setValue, toggleTool, toolOffer, withNewTools, type Draft, type Selection } from "./draft.ts";
import { examples, pro } from "./fixtures/capabilities.ts";
import { engineLine } from "./selection-words.ts";

const tick = (engine: EngineId, ...ids: string[]): Draft => ids.reduce(toggleTool, setEngine(emptyDraft(pro), pro, engine));

for (const { name, selection } of examples.resolved) {
  test(`example: ${name}`, () => {
    let draft = tick(selection.engine, ...selection.tools.map((tool) => tool.id));
    for (const { id, ...values } of selection.tools) {
      for (const [key, value] of Object.entries(values)) draft = setValue(draft, id, key, Number(value));
    }
    // The same ticks in catalogue order, with the controls the example leaves out at their defaults. A tool the section
    // does not offer (Fabric on our engine) is not sent, whatever the example says: only the server skips a ticked one.
    const tools = pro.tools.flatMap((tool) => {
      const sent = selection.tools.find((entry) => entry.id === tool.id);
      const defaults = Object.fromEntries(tool.engines[selection.engine].controls.map((control) => [control.key, control.default]));
      return sent && toolOffer(tool, selection.engine).available ? [{ ...defaults, ...sent }] : [];
    });
    assert.deepEqual(selectionRequest(draft, pro), tools.length ? { v: 1, engine: selection.engine, tools } : null);
  });
}

test("nothing ticked gives no request", () => {
  assert.equal(emptyDraft(pro).engine, "local");
  assert.equal(selectionRequest(emptyDraft(pro), pro), null);
  assert.equal(selectionRequest(toggleTool(tick("local", "heal"), "heal"), pro), null);
});

test("heal alone on our engine sends only heal", () => {
  assert.deepEqual(selectionRequest(tick("local", "heal"), pro),
    { v: 1, engine: "local", tools: [{ id: "heal", amount: 100, sensitivity: 50, evenTone: 0 }] });
});

test("changing the engine keeps the ticks it can and resets amounts to that engine's defaults", () => {
  const cloud = setValue(tick("retouch4me", "mattifier", "dodgeBurn", "fabric"), "dodgeBurn", "amount", 150);
  const local = setEngine(cloud, pro, "local");
  assert.deepEqual(selectionRequest(local, pro), { v: 1, engine: "local", tools: [{ id: "dodgeBurn", amount: 100 }] });
  assert.deepEqual(selectionRequest(setEngine(local, pro, "retouch4me"), pro),
    { v: 1, engine: "retouch4me", tools: [{ id: "dodgeBurn", amount: 100, warmth: 20 }] });
});

test("a tool the engine cannot run cannot be ticked", () => {
  const draft = emptyDraft(pro);
  for (const id of ["mattifier", "whiteTeeth", "cleanBackdrop", "fabric", "unknown"]) {
    assert.deepEqual(toggleTool(draft, id), draft, id);
  }
});

test("a tool the server has since taken away is not sent", () => {
  const draft = tick("retouch4me", "heal", "mattifier");
  const without = { ...pro, tools: pro.tools.map((tool) => tool.id !== "mattifier" ? tool
    : { ...tool, engines: { ...tool.engines, retouch4me: { ...tool.engines.retouch4me, available: false } } }) };
  assert.deepEqual(selectionRequest(draft, without), { v: 1, engine: "retouch4me", tools: [{ id: "heal", amount: 100 }] });
});

test("fabric is not offered on our engine in this section", () => {
  const fabric = pro.tools.find((tool) => tool.id === "fabric")!;
  assert.deepEqual(toolOffer(fabric, "local"), {
    available: false, reason: "Fabric with Ultimate Retoucher needs the clothes marked. Use the Fabric tool below.",
  });
  assert.deepEqual(toolOffer(fabric, "retouch4me"), { available: true, reason: null });
  assert.deepEqual(toolOffer(pro.tools.find((tool) => tool.id === "mattifier")!, "local"),
    { available: false, reason: "Not available with Ultimate Retoucher processing yet." });
});

test("fabric in a batch says why it is not part of it", () => {
  const fabric = pro.tools.find((tool) => tool.id === "fabric")!;
  assert.deepEqual(toolOffer(fabric, "local", "batch"), {
    available: false, reason: "Fabric with Ultimate Retoucher needs the clothes marked on each photo, so it is not part of a batch.",
  });
  assert.deepEqual(toolOffer(fabric, "retouch4me", "batch"), { available: true, reason: null });
});

test("a selection job's draft is read back from the job", () => {
  const selection: Selection = { v: 1, engine: "local", tools: [{ id: "dodgeBurn", amount: 140 }, { id: "heal", amount: 60, sensitivity: 40, evenTone: 10 }] };
  const draft = draftFromJob({ operationCode: "RETOUCH_SELECTION", params: { selection } }, pro);
  assert.ok(draft);
  assert.deepEqual(selectionRequest(draft, pro), { ...selection, tools: [selection.tools[1], selection.tools[0]] });
  assert.equal(draft.tools.mattifier, undefined);
});

const cloudJob: Pick<EditingJob, "operationCode" | "params"> = {
  operationCode: "RETOUCH_SELECTION",
  params: { selection: { v: 1, engine: "retouch4me", tools: [{ id: "dodgeBurn", amount: 140, warmth: 35 }, { id: "fabric", amount: 60 }] } },
};

test("a cloud job read back starts on our engine", () => {
  const draft = draftFromJob(cloudJob, pro);
  assert.ok(draft);
  assert.equal(draft.engine, "local");
  // As if the customer had switched it by hand: the ticks our engine runs, with its own amounts.
  assert.deepEqual(draft, setEngine(tick("retouch4me", "dodgeBurn", "fabric"), pro, "local"));
  assert.deepEqual(selectionRequest(draft, pro), { v: 1, engine: "local", tools: [{ id: "dodgeBurn", amount: 100 }] });
});

test("a Free account that opens a cloud job can review and start the tools our engine runs", () => {
  const proOnly = { code: "pro_required", message: "Retouch4me Cloud is part of Pro." };
  const free: Capabilities = {
    ...pro, plan: "free",
    engines: pro.engines.map((engine) => engine.id === "retouch4me" ? { ...engine, allowed: false, reason: proOnly } : engine),
  };
  const draft = draftFromJob(cloudJob, free);
  assert.ok(draft);
  const request = selectionRequest(draft, free);
  assert.deepEqual(request?.tools.map((tool) => tool.id), ["dodgeBurn"]);
  // The button is live: the engine shown as chosen is one this account may use.
  const { provider } = engineChoice({ providers: ["local", "retouch4me"], chosen: draft.engine, rawPhoto: false, cloud: cloudGate(free, false) });
  assert.equal(provider, draft.engine);
  assert.equal(engineLine(draft.engine), "Processed by Ultimate Retoucher on our servers.");
});

test("only a selection job of this version has a draft", () => {
  const selection: Selection = { v: 1, engine: "local", tools: [{ id: "heal", amount: 100 }] };
  assert.equal(draftFromJob({ operationCode: "DODGE_BURN", params: { selection } }, pro), null);
  assert.equal(draftFromJob({ operationCode: "RETOUCH_SELECTION" }, pro), null);
  assert.equal(draftFromJob({ operationCode: "RETOUCH_SELECTION", params: { selection: { ...selection, v: 2 } as never } }, pro), null);
  assert.equal(draftFromJob({ operationCode: "RETOUCH_SELECTION", params: { selection: { ...selection, engine: "other" } as never } }, pro), null);
});

test("a ticked tool with the amount 0 is sent: the server says what is skipped", () => {
  assert.deepEqual(selectionRequest(setValue(tick("retouch4me", "heal"), "heal", "amount", 0), pro),
    { v: 1, engine: "retouch4me", tools: [{ id: "heal", amount: 0 }] });
});

test("a tool that becomes available after the draft was made can be ticked", () => {
  const without = { ...pro, tools: pro.tools.map((tool) => tool.id !== "heal" ? tool
    : { ...tool, engines: { ...tool.engines, local: { ...tool.engines.local, available: false } } }) };
  const made = setValue(toggleTool(emptyDraft(without), "dodgeBurn"), "dodgeBurn", "amount", 60);
  assert.deepEqual(toggleTool(made, "heal"), made, "not while it is unavailable");
  const now = toggleTool(withNewTools(made, pro), "heal");
  assert.deepEqual(selectionRequest(now, pro), { v: 1, engine: "local", tools: [
    { id: "heal", amount: 100, sensitivity: 50, evenTone: 0 }, { id: "dodgeBurn", amount: 60 },
  ] });
  assert.equal(withNewTools(now, pro), now, "a draft that has every tool stays as it is");
});
