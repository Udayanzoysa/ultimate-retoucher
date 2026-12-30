import { engineName, type Capabilities, type EngineId, type ToolControl, type ToolInfo } from "../engine/capabilities.ts";
import { clickHead, type Section } from "../panel/open-section.ts";
import { toolOffer, withNewTools, type Draft, type SelectionMode } from "../selection/draft.ts";

/** What the panel shows: always one view. */
export type PanelView = "retouch" | "raw" | "more" | "adjust";

/** What a rail entry stands for: a retouch tool, or one of the other views. */
export type RailPick = { kind: "tool"; id: string } | { kind: "view"; id: "raw" | "more" | "adjust" };

/**
 * `listed`: the single tools are listed while no section is open (More tools was picked, or the page opened on a single
 * tool’s job).
 * `openTool`: the rail tool whose settings Retouch shows; it is remembered while another view is on screen.
 */
export type RailState = { section: Section; listed: boolean; openTool: string | null };

/** The state after a pick. `closeTool`: the pick leaves a single tool’s section, so the page closes that tool. */
export type RailChange = RailState & { closeTool: boolean };

/** Which of the two tool views the page has: Retouch (several tools in one job) and More tools (the single tools). */
export type Offered = { retouch: boolean; more: boolean };

/** A retouch tool in the rail. `on`: it is switched on in the draft. */
export type RailTool = { id: string; name: string; on: boolean };

/** `on`: the tool is switched on. `disabled`: it takes the focus and shows its tip, and a press does nothing. `gap`: a line stands before it. */
export type RailEntry = { pick: RailPick; name: string; on?: boolean; disabled?: boolean; gap?: boolean };

/** What the photo page’s rail depends on. */
export type RailPage = {
  /** The page’s job is not loaded yet, or couldn’t load. */
  jobUnknown: boolean;
  /** The photo is a Camera RAW photo. */
  raw: boolean;
  tools: readonly RailTool[];
  /** The page has single tools. */
  singles: boolean;
  /** There is a photo. */
  photo: boolean;
  uploading: boolean;
  /** An edit is running or on its way. */
  editing: boolean;
  /** The tools wait for the Camera RAW photo’s development. */
  waiting: boolean;
  /** The view the panel shows, and the section it was asked for. */
  view: PanelView;
  section: Section;
  /** The job on screen: one of several tools, or one of Adjust. `singleTool`: a single tool is chosen, or it made the job. */
  retouchJob: boolean;
  manualJob: boolean;
  singleTool: boolean;
  /** The other views’ names. */
  names: Readonly<Record<"raw" | "more" | "adjust", string>>;
};

/** A tool that is on, with its main amount: its first control’s label and value, both null for a tool without controls. */
export type ToolOn = { id: string; name: string; label: string | null; amount: number | null };

/** The key of a rail entry: `tool:<id>` or `view:<id>`. */
export function railKey(pick: RailPick): string {
  return `${pick.kind}:${pick.id}`;
}

/**
 * The one view for a section. A single tool’s section belongs to More tools. With no section open it is Retouch,
 * or More tools once the single tools are listed. A view the page does not have gives way to the other one.
 */
export function panelView(section: Section, listed: boolean, offered: Offered): PanelView {
  if (section === "raw" || section === "adjust" || section === "retouch") return section;
  if (section === "tool") return offered.more || !offered.retouch ? "more" : "retouch";
  if (listed && offered.more) return "more";
  if (offered.retouch) return "retouch";
  return offered.more ? "more" : "retouch";
}

/** What a pick in the rail does to the panel. It never sees the draft, so opening a tool cannot switch it on or off. */
export function pickRail(state: RailState, pick: RailPick, offered: Offered): RailChange {
  const view = panelView(state.section, state.listed, offered);
  if (pick.kind === "tool") {
    // The open tool, picked again, closes. A tool remembered behind another view was not on screen, so the pick opens it.
    const openTool = view === "retouch" && state.openTool === pick.id ? null : pick.id;
    return { section: "retouch", listed: false, openTool, closeTool: state.section === "tool" };
  }
  if (pick.id === "more") {
    // Picked while it is shown, More tools closes, and with it the single tool in use; Retouch comes back where the page has it.
    return view === "more"
      ? { section: null, listed: false, openTool: state.openTool, closeTool: state.section === "tool" }
      : { section: null, listed: true, openTool: state.openTool, closeTool: false };
  }
  // Camera RAW and Adjust keep the rule of a section head: picked again they close, and they close a single tool in use.
  const { section, closeTool } = clickHead(state.section, { head: pick.id }, false);
  return { section, listed: false, openTool: state.openTool, closeTool };
}

/**
 * The photo page’s rail: Camera RAW, the tools, then More tools and Adjust. While a photo uploads or an edit runs, the
 * entry whose view is shown, or whose job is on screen, still opens; every other one is blocked.
 */
export function railEntries(page: RailPage): RailEntry[] {
  if (page.jobUnknown) return [];
  const blocked = page.uploading || page.editing;
  const toolsBlocked = page.waiting || (blocked && page.view !== "retouch" && !page.retouchJob);
  const entries: RailEntry[] = [];
  // Camera RAW takes the next change while the last one develops, so only an upload blocks it.
  if (page.raw) entries.push({ pick: { kind: "view", id: "raw" }, name: page.names.raw, disabled: page.uploading });
  for (const { id, name, on } of page.tools) entries.push({ pick: { kind: "tool", id }, name, on, disabled: toolsBlocked });
  if (page.singles) {
    entries.push({ pick: { kind: "view", id: "more" }, name: page.names.more, gap: true, disabled: blocked && page.view !== "more" && !page.singleTool });
  }
  if (page.photo) {
    entries.push({
      pick: { kind: "view", id: "adjust" }, name: page.names.adjust, gap: !page.singles,
      disabled: blocked && page.section !== "adjust" && !page.manualJob,
    });
  }
  return entries;
}

/** `railKey` of the entry whose panel is shown; null while Retouch shows its overview. */
export function activeKey(view: PanelView, openTool: string | null): string | null {
  if (view === "retouch") return openTool ? railKey({ kind: "tool", id: openTool }) : null;
  return railKey({ kind: "view", id: view });
}

type Entry = Draft["tools"][string];

/** The tools the chosen processing mode (the draft’s engine) runs, in catalogue order, each with its entry in the draft. */
function offeredTools(capabilities: Capabilities, draft: Draft, mode?: SelectionMode): { tool: ToolInfo; entry: Entry | undefined }[] {
  const { engine, tools } = withNewTools(draft, capabilities);
  return capabilities.tools.filter((tool) => toolOffer(tool, engine, mode).available).map((tool) => ({ tool, entry: tools[tool.id] }));
}

/** The rail’s tool entries: only what the chosen processing mode runs. */
export function railTools(capabilities: Capabilities, draft: Draft, mode?: SelectionMode): RailTool[] {
  return offeredTools(capabilities, draft, mode).map(({ tool, entry }) => ({ id: tool.id, name: tool.name, on: entry?.on ?? false }));
}

/** The open tool while the rail still offers it, else null: a tool the chosen processing mode cannot run is never shown. */
export function shownTool(openTool: string | null, tools: readonly { id: string }[]): string | null {
  return tools.some((tool) => tool.id === openTool) ? openTool : null;
}

/** The tools that are on, in catalogue order: the same tools `selectionRequest` sends. */
export function toolsOn(capabilities: Capabilities, draft: Draft, mode?: SelectionMode): ToolOn[] {
  return offeredTools(capabilities, draft, mode).flatMap(({ tool, entry }) => {
    if (!entry?.on) return [];
    const main: ToolControl | undefined = tool.engines[draft.engine].controls[0];
    return [{ id: tool.id, name: tool.name, label: main?.label ?? null, amount: main ? entry.values[main.key] ?? main.default : null }];
  });
}

/** Whether Reset would change nothing. A tool the draft has no entry for has nothing to reset. */
export function atDefaults(draft: Draft, tool: ToolInfo): boolean {
  const entry = draft.tools[tool.id];
  return !entry || tool.engines[draft.engine].controls.every((control) => (entry.values[control.key] ?? control.default) === control.default);
}

/** One tool’s settings back at the defaults of the chosen processing mode. On or off stays as it is, and so does every other tool. */
export function resetTool(draft: Draft, tool: ToolInfo): Draft {
  const entry = draft.tools[tool.id];
  if (!entry) return draft;
  const values = Object.fromEntries(tool.engines[draft.engine].controls.map((control) => [control.key, control.default]));
  return { ...draft, tools: { ...draft.tools, [tool.id]: { ...entry, values } } };
}

export function onCountLine(count: number): string {
  if (count === 0) return "No tools on yet";
  return count === 1 ? "1 tool on" : `${count} tools on`;
}

const nameList = new Intl.ListFormat("en-GB", { type: "conjunction" });

/**
 * What the rail leaves out in the chosen processing mode, as lines for the customer: one that names the tools only the
 * other mode runs, then the reason `toolOffer` gives for each tool that needs marks first.
 */
export function hiddenToolNotes(capabilities: Capabilities, draft: Draft, mode?: SelectionMode): string[] {
  const other: EngineId = draft.engine === "local" ? "retouch4me" : "local";
  const here = (tool: ToolInfo) => tool.engines[draft.engine];
  const elsewhere = capabilities.tools.filter((tool) => !here(tool).available && toolOffer(tool, other, mode).available);
  const marked = capabilities.tools.filter((tool) => here(tool).available && here(tool).needsMarks);
  return [
    ...(elsewhere.length ? [`${engineName(other)} also has ${nameList.format(elsewhere.map((tool) => tool.name))}.`] : []),
    ...marked.flatMap((tool) => toolOffer(tool, draft.engine, mode).reason ?? []),
  ];
}
