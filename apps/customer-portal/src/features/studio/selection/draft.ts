import { retouchSelectionCode, type EditingJob } from "../api.ts";
import { reasonText, type Capabilities, type EngineId, type ToolInfo } from "../engine/capabilities.ts";

/** The checked tools for one photo on one engine, as the server takes them. */
export type Selection = { v: 1; engine: EngineId; tools: { id: string; [key: string]: number | string }[] };

/** The ticks and amounts on screen. `tools` holds only what the engine can run here, so nothing else can be ticked. */
export type Draft = { engine: EngineId; tools: Record<string, { on: boolean; values: Record<string, number> }> };

/** Where the ticks are made: beside one photo, or for many photos at once. */
export type SelectionMode = "photo" | "batch";

/** Whether a tool can be ticked for this engine, and the words under it when not. */
export function toolOffer(tool: ToolInfo, engine: EngineId, mode: SelectionMode = "photo"): { available: boolean; reason: string | null } {
  const { available, reason, needsMarks } = tool.engines[engine];
  if (!available) return { available, reason: reasonText(reason) };
  if (needsMarks) {
    const needs = `${tool.name} with Standard needs the clothes marked`;
    return {
      available: false,
      reason: mode === "batch" ? `${needs} on each photo, so it is not part of a batch.` : `${needs}. Use the ${tool.name} tool in More tools.`,
    };
  }
  return { available, reason: null };
}

function startingDraft(capabilities: Capabilities, engine: EngineId): Draft {
  return {
    engine,
    tools: Object.fromEntries(capabilities.tools.filter((tool) => toolOffer(tool, engine).available).map((tool) => [tool.id, {
      on: false, values: Object.fromEntries(tool.engines[engine].controls.map((control) => [control.key, control.default])),
    }])),
  };
}

export function emptyDraft(capabilities: Capabilities): Draft {
  return startingDraft(capabilities, "local");
}

/** The draft with an entry for each tool that became available since it was made, so that tool can be ticked too. */
export function withNewTools(draft: Draft, capabilities: Capabilities): Draft {
  const { tools } = startingDraft(capabilities, draft.engine);
  return Object.keys(tools).every((id) => draft.tools[id]) ? draft : { ...draft, tools: { ...tools, ...draft.tools } };
}

export function toggleTool(draft: Draft, id: string): Draft {
  const tool = draft.tools[id];
  return tool ? { ...draft, tools: { ...draft.tools, [id]: { ...tool, on: !tool.on } } } : draft;
}

export function setValue(draft: Draft, id: string, key: string, value: number): Draft {
  const tool = draft.tools[id];
  return tool ? { ...draft, tools: { ...draft.tools, [id]: { ...tool, values: { ...tool.values, [key]: value } } } } : draft;
}

/** Keeps the ticks the engine can run. Amounts mean something else on each engine, so they go back to its defaults. */
export function setEngine(draft: Draft, capabilities: Capabilities, engine: EngineId): Draft {
  return Object.keys(draft.tools).filter((id) => draft.tools[id].on).reduce(toggleTool, startingDraft(capabilities, engine));
}

/** What is sent: the ticked tools in catalogue order with every control written out, or null when nothing is ticked. */
export function selectionRequest(draft: Draft, capabilities: Capabilities): Selection | null {
  const tools = capabilities.tools.flatMap((tool) => {
    const entry = draft.tools[tool.id];
    if (!entry?.on || !toolOffer(tool, draft.engine).available) return [];
    const values = tool.engines[draft.engine].controls.map((control) => [control.key, entry.values[control.key] ?? control.default]);
    return [{ id: tool.id, ...Object.fromEntries(values) as Record<string, number> }];
  });
  return tools.length ? { v: 1, engine: draft.engine, tools } : null;
}

/**
 * The ticks a selection job was made with; null for any other job, or a selection this page does not know how to read.
 * The draft is always on our engine: a job that ran on the cloud is read as if the customer had switched it back by hand,
 * so the page never chooses the vendor by itself.
 */
export function draftFromJob(job: Pick<EditingJob, "operationCode" | "params">, capabilities: Capabilities): Draft | null {
  if (job.operationCode !== retouchSelectionCode || !job.params || !("selection" in job.params)) return null;
  const { v, engine, tools } = job.params.selection;
  if (v !== 1 || (engine !== "local" && engine !== "retouch4me")) return null;
  let draft = startingDraft(capabilities, engine);
  for (const { id, ...values } of tools) {
    if (!draft.tools[id]) continue;
    draft = toggleTool(draft, id);
    for (const [key, value] of Object.entries(values)) if (typeof value === "number") draft = setValue(draft, id, key, value);
  }
  return engine === "local" ? draft : setEngine(draft, capabilities, "local");
}
