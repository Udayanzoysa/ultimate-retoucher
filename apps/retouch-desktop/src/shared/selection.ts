/**
 * What will really run for one photo on one engine: the ticked tools the engine can run, with their values. The rules
 * and the results are the server's (`test/fixtures/selection-examples-v1.json`), with one difference: the server
 * refuses a tool the engine cannot run, the app leaves it out and reports it, so one selection can go to many photos.
 */
import { CATALOGUE, toolEntry, type CatalogueToolId, type EngineId, type ReasonCode } from "./catalogue.ts";
import { isCloudTool, type CloudTools } from "./cloud-tools.ts";
import { DEFAULT_RETOUCH, TOOL_ORDER, type Circle, type RetouchSettings } from "./retouch.ts";

/** A tool that runs, with every control of its engine. `marks`: Fabric on our own engine only. */
export type SelectedTool = {
  id: CatalogueToolId; amount: number;
  sensitivity?: number; evenTone?: number; creases?: number; colour?: number; warmth?: number; marks?: Circle[];
};
/** One task of a Retouch4me Cloud request. `Alpha2` is Dodge & Burn's warmth. */
export type VendorTask = { Plugin: string; Scale: 0; Alpha1: number; Alpha2?: number; Layer: 0 };
export type LeftOut = { id: CatalogueToolId; reason: ReasonCode };
/** A ticked tool that does nothing, for one reason, and on how many photos. */
export type LeftOutCount = LeftOut & { photos: number };

export type Resolved = {
  version: 1;
  mapping: 1;
  engine: EngineId;
  /** In catalogue order. */
  tools: SelectedTool[];
  /** Ticked, but with nothing to do on this photo. */
  skipped: LeftOut[];
  /** Ticked, but the engine does not have the tool. */
  unavailable: LeftOut[];
  /** `retouch4me` only: exactly one task per tool, in the vendor's order. */
  tasks?: VendorTask[];
  /** `local` only: the engine's settings, with exactly `tools` on. */
  settings?: RetouchSettings;
};

/** A tool's stored values for this engine, from both sides of a photo's settings. */
export function storedValues(retouch: RetouchSettings, cloud: CloudTools, id: CatalogueToolId, engine: EngineId): { on: boolean; amount: number } & Record<string, unknown> {
  if (isCloudTool(id)) return cloud[id];
  if (id === "eyeBrilliance" && engine === "retouch4me") return { ...retouch[id], amount: cloud.eyeBrillianceAmount ?? retouch[id].amount };
  return id === "dodgeBurn" ? { ...retouch.dodgeBurn, warmth: cloud.dodgeBurnWarmth } : retouch[id];
}

function taskOf(tool: SelectedTool): VendorTask {
  const { plugin, standardPercent } = toolEntry(tool.id).retouch4me;
  return {
    Plugin: plugin, Scale: 0,
    // In whole numbers, a half rounding up, as the server does it. A tool that runs always reaches the vendor: at least 0.01.
    Alpha1: Math.max(Math.floor((tool.amount * standardPercent + 50) / 100), 1) / 100,
    ...(tool.warmth === undefined ? {} : { Alpha2: tool.warmth / 100 }),
    Layer: 0,
  };
}

/** Whether the tool would change nothing: its amount is 0, or it is our own engine's Fabric with both its controls at 0. */
const changesNothing = ({ amount, creases, colour }: SelectedTool): boolean => amount === 0 || (creases === 0 && colour === 0);

export function resolveSelection(retouch: RetouchSettings, cloud: CloudTools, engine: EngineId): Resolved {
  const tools: SelectedTool[] = [];
  const skipped: LeftOut[] = [];
  const unavailable: LeftOut[] = [];
  for (const entry of CATALOGUE.tools) {
    const { id } = entry;
    const values = storedValues(retouch, cloud, id, engine);
    if (!values.on) continue;
    const { available, needsMarks, reason, controls } = entry[engine];
    if (!available) {
      unavailable.push({ id, reason: reason ?? "not_on_engine" });
      continue;
    }
    // The stored amount may be past this engine's range (Heal goes to 200 here, to 100 in the cloud): its nearest limit is used.
    const given = controls.map(({ key, min, max }) => [key, Math.min(max, Math.max(min, values[key] as number))]);
    const tool = { id, ...Object.fromEntries(given) } as SelectedTool;
    if (changesNothing(tool)) {
      skipped.push({ id, reason: "amount_zero" });
      continue;
    }
    if (needsMarks && retouch.fabric.marks.length === 0) {
      skipped.push({ id, reason: "no_marks" });
      continue;
    }
    if (needsMarks) tool.marks = structuredClone(retouch.fabric.marks);
    tools.push(tool);
  }
  const resolved: Resolved = { version: 1, mapping: 1, engine, tools, skipped, unavailable };
  if (engine === "retouch4me") {
    resolved.tasks = CATALOGUE.cloudOrder.flatMap((id) => tools.filter((tool) => tool.id === id).map(taskOf));
  } else {
    const settings = structuredClone(retouch);
    for (const id of TOOL_ORDER) settings[id].on = tools.some((tool) => tool.id === id);
    // The contract: a Fabric that changes nothing is written as if it had never been ticked.
    if (skipped.some(({ id, reason }) => id === "fabric" && reason === "amount_zero")) settings.fabric = structuredClone(DEFAULT_RETOUCH.fabric);
    resolved.settings = settings;
  }
  return resolved;
}

/** The selection as the server's resolver takes it. */
export function selectionRequest(resolved: Resolved): { v: 1; engine: EngineId; tools: object[] } {
  return { v: 1, engine: resolved.engine, tools: structuredClone(resolved.tools) };
}

/** The ticked tools that will not run on these photos, by tool and reason, in catalogue order. */
export function leftOutOf(photos: readonly Pick<Resolved, "skipped" | "unavailable">[]): LeftOutCount[] {
  const counts = new Map<string, LeftOutCount>();
  for (const { skipped, unavailable } of photos) {
    for (const { id, reason } of [...skipped, ...unavailable]) {
      const key = `${id} ${reason}`;
      counts.set(key, { id, reason, photos: (counts.get(key)?.photos ?? 0) + 1 });
    }
  }
  return CATALOGUE.tools.flatMap(({ id }) => [...counts.values()].filter((left) => left.id === id));
}

/** The names of the tools that will run: "Heal, Dodge & Burn"; empty when none will. */
export function toolsSummary(resolved: Resolved): string {
  return resolved.tools.map((tool) => toolEntry(tool.id).name).join(", ");
}
