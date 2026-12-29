import assert from "node:assert/strict";
import { test } from "node:test";
import type { Capabilities, EngineId, ToolInfo } from "../engine/capabilities.ts";
import { clickHead, type Section } from "../panel/open-section.ts";
import { emptyDraft, selectionRequest, setEngine, setValue, toggleTool, type Draft } from "../selection/draft.ts";
import { pro } from "../selection/fixtures/capabilities.ts";
import {
  activeKey, atDefaults, hiddenToolNotes, onCountLine, panelView, pickRail, railKey, railTools, resetTool, shownTool, toolsOn,
  type RailState,
} from "./rail-state.ts";

const tick = (engine: EngineId, ...ids: string[]): Draft => ids.reduce(toggleTool, setEngine(emptyDraft(pro), pro, engine));
const tool = (id: string): ToolInfo => pro.tools.find((entry) => entry.id === id)!;
const ids = (list: readonly { id: string }[]) => list.map((entry) => entry.id);
const both = { retouch: true, more: true };
const STANDARD = ["heal", "dodgeBurn", "volume", "skinTone", "eyeVessels", "eyeBrilliance"];
const PREMIUM = ["heal", "mattifier", "dodgeBurn", "volume", "skinTone", "eyeVessels", "eyeBrilliance", "whiteTeeth", "fabric", "cleanBackdrop"];

test("the panel shows the view its section names", () => {
  assert.equal(panelView("raw", true, both), "raw");
  assert.equal(panelView("adjust", true, both), "adjust");
  assert.equal(panelView("retouch", true, both), "retouch");
  assert.equal(panelView("tool", false, both), "more");
  assert.equal(panelView("tool", false, { retouch: true, more: false }), "retouch");
  assert.equal(panelView("tool", false, { retouch: false, more: false }), "more");
});

test("with no section the panel shows Retouch, or the single tools once they are listed", () => {
  assert.equal(panelView(null, false, both), "retouch");
  assert.equal(panelView(null, true, both), "more");
  assert.equal(panelView(null, true, { retouch: true, more: false }), "retouch");
  assert.equal(panelView(null, false, { retouch: false, more: true }), "more");
  assert.equal(panelView(null, false, { retouch: false, more: false }), "retouch");
});

test("a rail tool opens its settings in Retouch", () => {
  assert.deepEqual(pickRail({ section: null, listed: false, openTool: null }, { kind: "tool", id: "heal" }, both),
    { section: "retouch", listed: false, openTool: "heal", closeTool: false });
  assert.deepEqual(pickRail({ section: "retouch", listed: false, openTool: "heal" }, { kind: "tool", id: "dodgeBurn" }, both),
    { section: "retouch", listed: false, openTool: "dodgeBurn", closeTool: false });
  assert.deepEqual(pickRail({ section: "adjust", listed: false, openTool: null }, { kind: "tool", id: "heal" }, both),
    { section: "retouch", listed: false, openTool: "heal", closeTool: false });
});

test("the open rail tool, picked again, closes", () => {
  assert.deepEqual(pickRail({ section: "retouch", listed: false, openTool: "heal" }, { kind: "tool", id: "heal" }, both),
    { section: "retouch", listed: false, openTool: null, closeTool: false });
  assert.deepEqual(pickRail({ section: null, listed: false, openTool: "heal" }, { kind: "tool", id: "heal" }, both),
    { section: "retouch", listed: false, openTool: null, closeTool: false });
});

test("a rail tool picked from the single tools opens, and closes the single tool in use", () => {
  // The remembered tool was not on screen there, so the same pick opens it.
  assert.deepEqual(pickRail({ section: "tool", listed: true, openTool: "heal" }, { kind: "tool", id: "heal" }, both),
    { section: "retouch", listed: false, openTool: "heal", closeTool: true });
  assert.deepEqual(pickRail({ section: null, listed: true, openTool: "heal" }, { kind: "tool", id: "heal" }, both),
    { section: "retouch", listed: false, openTool: "heal", closeTool: false });
});

test("Camera RAW and Adjust open and close as their heads did", () => {
  const sections: Section[] = [null, "tool", "retouch", "raw", "adjust"];
  for (const section of sections) {
    for (const id of ["raw", "adjust"] as const) {
      const head = clickHead(section, { head: id }, false);
      assert.deepEqual(pickRail({ section, listed: true, openTool: "heal" }, { kind: "view", id }, both),
        { section: head.section, listed: false, openTool: "heal", closeTool: Boolean(head.closeTool) });
    }
  }
});

test("More tools lists the single tools, and picked again goes back", () => {
  const more = { kind: "view", id: "more" } as const;
  assert.deepEqual(pickRail({ section: "retouch", listed: false, openTool: "heal" }, more, both),
    { section: null, listed: true, openTool: "heal", closeTool: false });
  assert.deepEqual(pickRail({ section: "adjust", listed: false, openTool: null }, more, both),
    { section: null, listed: true, openTool: null, closeTool: false });
  assert.deepEqual(pickRail({ section: null, listed: true, openTool: "heal" }, more, both),
    { section: null, listed: false, openTool: "heal", closeTool: false });
  assert.deepEqual(pickRail({ section: "tool", listed: true, openTool: null }, more, both),
    { section: null, listed: false, openTool: null, closeTool: true });
});

test("the rail marks the entry whose panel is shown", () => {
  assert.equal(railKey({ kind: "tool", id: "heal" }), "tool:heal");
  assert.equal(railKey({ kind: "view", id: "raw" }), "view:raw");
  assert.equal(activeKey("retouch", "heal"), "tool:heal");
  assert.equal(activeKey("retouch", null), null);
  assert.equal(activeKey("more", "heal"), "view:more");
  assert.equal(activeKey("raw", null), "view:raw");
  assert.equal(activeKey("adjust", "heal"), "view:adjust");
});

test("the rail offers only the tools the chosen mode runs", () => {
  assert.deepEqual(ids(railTools(pro, emptyDraft(pro))), STANDARD);
  assert.deepEqual(ids(railTools(pro, emptyDraft(pro), "batch")), STANDARD);
  assert.deepEqual(ids(railTools(pro, setEngine(emptyDraft(pro), pro, "retouch4me"))), PREMIUM);
  assert.deepEqual(railTools(pro, tick("local", "skinTone")).filter((entry) => entry.on), [{ id: "skinTone", name: tool("skinTone").name, on: true }]);
});

test("a tool only the other mode runs leaves the rail and its panel when the mode changes", () => {
  const premium = setValue(tick("retouch4me", "mattifier", "dodgeBurn", "fabric"), "dodgeBurn", "amount", 150);
  const standard = setEngine(premium, pro, "local");
  assert.deepEqual(toolsOn(pro, standard), [{ id: "dodgeBurn", name: tool("dodgeBurn").name, label: "Amount", amount: 100 }]);
  assert.equal(shownTool("mattifier", railTools(pro, standard)), null);
  assert.equal(shownTool("dodgeBurn", railTools(pro, standard)), "dodgeBurn");
  assert.equal(shownTool("mattifier", railTools(pro, premium)), "mattifier");
  assert.equal(shownTool(null, railTools(pro, premium)), null);
});

test("the tools that are on are listed in catalogue order with their main amount", () => {
  const draft = setValue(tick("local", "dodgeBurn", "heal"), "heal", "amount", 60);
  assert.deepEqual(toolsOn(pro, draft), [
    { id: "heal", name: tool("heal").name, label: "Amount", amount: 60 },
    { id: "dodgeBurn", name: tool("dodgeBurn").name, label: "Amount", amount: 100 },
  ]);
  assert.deepEqual(toolsOn(pro, tick("local", "eyeVessels")), [{ id: "eyeVessels", name: tool("eyeVessels").name, label: "Strength", amount: 100 }]);
  assert.deepEqual(toolsOn(pro, emptyDraft(pro)), []);
});

test("the list of tools that are on is what gets sent", () => {
  const draft = setValue(tick("local", "dodgeBurn", "heal"), "heal", "amount", 60);
  assert.deepEqual(ids(toolsOn(pro, draft)), ids(selectionRequest(draft, pro)!.tools));
  const without: Capabilities = { ...pro, tools: pro.tools.filter((entry) => entry.id !== "mattifier") };
  const cloud = tick("retouch4me", "heal", "mattifier");
  assert.deepEqual(ids(toolsOn(without, cloud)), ["heal"]);
  assert.deepEqual(ids(toolsOn(without, cloud)), ids(selectionRequest(cloud, without)!.tools));
});

test("settings can be changed while a tool is off, and are kept for when it is switched on", () => {
  const off = setValue(emptyDraft(pro), "heal", "sensitivity", 80);
  assert.deepEqual(toolsOn(pro, off), []);
  assert.equal(selectionRequest(off, pro), null);
  assert.deepEqual(selectionRequest(toggleTool(off, "heal"), pro),
    { v: 1, engine: "local", tools: [{ id: "heal", amount: 100, sensitivity: 80, evenTone: 0 }] });
});

test("Reset puts one tool's settings back and leaves on, off and the other tools alone", () => {
  const draft = setValue(setValue(tick("local", "heal", "dodgeBurn"), "heal", "sensitivity", 80), "dodgeBurn", "amount", 150);
  assert.equal(atDefaults(draft, tool("heal")), false);
  const reset = resetTool(draft, tool("heal"));
  assert.deepEqual(reset.tools.heal, { on: true, values: { amount: 100, sensitivity: 50, evenTone: 0 } });
  assert.equal(reset.tools.dodgeBurn, draft.tools.dodgeBurn);
  assert.equal(atDefaults(reset, tool("heal")), true);
  const off = resetTool(setValue(emptyDraft(pro), "heal", "amount", 20), tool("heal"));
  assert.deepEqual(off.tools.heal, { on: false, values: { amount: 100, sensitivity: 50, evenTone: 0 } });
  const cloud = resetTool(setValue(tick("retouch4me", "dodgeBurn"), "dodgeBurn", "warmth", 35), tool("dodgeBurn"));
  assert.deepEqual(cloud.tools.dodgeBurn, { on: true, values: { amount: 100, warmth: 20 } });
});

test("Reset and the default check leave a tool the mode cannot run alone", () => {
  const draft = emptyDraft(pro);
  assert.equal(resetTool(draft, tool("mattifier")), draft);
  assert.equal(atDefaults(draft, tool("mattifier")), true);
});

test("a tool without settings has no amount to show", () => {
  const side = { available: true, reason: null, needsMarks: false, controls: [] };
  const plain: ToolInfo = { id: "plain", name: "Plain", engines: { local: side, retouch4me: side } };
  const capabilities: Capabilities = { ...pro, tools: [...pro.tools, plain] };
  const draft = toggleTool(emptyDraft(capabilities), "plain");
  assert.deepEqual(toolsOn(capabilities, draft), [{ id: "plain", name: "Plain", label: null, amount: null }]);
  assert.equal(atDefaults(draft, plain), true);
});

test("the count line says how many tools are on", () => {
  assert.equal(onCountLine(0), "No tools on yet");
  assert.equal(onCountLine(1), "1 tool on");
  assert.equal(onCountLine(3), "3 tools on");
});

test("the notes name the tools the chosen mode leaves out", () => {
  const names = (...list: string[]) => list.map((id) => tool(id).name);
  const [mattifier, whiteTeeth, cleanBackdrop] = names("mattifier", "whiteTeeth", "cleanBackdrop");
  assert.deepEqual(hiddenToolNotes(pro, emptyDraft(pro)), [
    `Premium also has ${mattifier}, ${whiteTeeth} and ${cleanBackdrop}.`,
    "Fabric with Standard needs the clothes marked. Use the Fabric tool in More tools.",
  ]);
  assert.deepEqual(hiddenToolNotes(pro, emptyDraft(pro), "batch"), [
    `Premium also has ${mattifier}, ${whiteTeeth} and ${cleanBackdrop}.`,
    "Fabric with Standard needs the clothes marked on each photo, so it is not part of a batch.",
  ]);
  assert.deepEqual(hiddenToolNotes(pro, setEngine(emptyDraft(pro), pro, "retouch4me")), []);
  const only = (...list: string[]): Capabilities => ({ ...pro, tools: pro.tools.filter((entry) => list.includes(entry.id)) });
  assert.deepEqual(hiddenToolNotes(only("heal", "mattifier"), emptyDraft(only("heal", "mattifier"))), [`Premium also has ${mattifier}.`]);
  assert.deepEqual(hiddenToolNotes(only("heal", "mattifier", "whiteTeeth"), emptyDraft(only("heal", "mattifier", "whiteTeeth"))),
    [`Premium also has ${mattifier} and ${whiteTeeth}.`]);
  assert.deepEqual(hiddenToolNotes(only("heal"), emptyDraft(only("heal"))), []);
});
