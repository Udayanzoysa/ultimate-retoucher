import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Capabilities, EngineId, ToolControl } from "../../engine/capabilities.ts";

/** For tests only: the shared contract files, and the capabilities answer the server makes from the catalogue. */
const read = (name: string): unknown => JSON.parse(readFileSync(join(import.meta.dirname, name), "utf8"));

type CatalogueEngine = { available: boolean; needsMarks: boolean; reason: string | null; controls: ToolControl[] };
const catalogue = read("catalogue-v1.json") as {
  reasons: Record<string, string>;
  tools: ({ id: string; name: string } & Record<EngineId, CatalogueEngine>)[];
};

type Example = { name: string; selection: { v: 1; engine: EngineId; tools: { id: string; [key: string]: number | string }[] } };
export const examples = read("selection-examples-v1.json") as { resolved: Example[] };

const engine = ({ available, needsMarks, reason, controls }: CatalogueEngine) => ({
  available, needsMarks, controls, reason: reason ? { code: reason, message: catalogue.reasons[reason] } : null,
});

export const pro: Capabilities = {
  catalogueVersion: 1, selectionVersion: 1, mappingVersion: 1, plan: "pro",
  engines: [
    { id: "local", name: "Ultimate Retoucher", isDefault: true, allowed: true, reason: null, simulated: false },
    { id: "retouch4me", name: "Retouch4me Cloud", isDefault: false, allowed: true, reason: null, simulated: true },
  ],
  tools: catalogue.tools.map((tool) => ({
    id: tool.id, name: tool.name, engines: { local: engine(tool.local), retouch4me: engine(tool.retouch4me) },
  })),
  pricing: { version: "staging-1", simulated: true, unit: "photo", credits: { local: 1, retouch4me: 2 } },
  limits: { batchPhotos: 2000 },
};
