import { api } from "@founders/api-client";

/** The stored provider values; people see `engineName`. */
export type EngineId = "local" | "retouch4me";

export type Reason = { code: string; message: string };

export interface EngineInfo {
  id: EngineId;
  name: string;
  isDefault: boolean;
  allowed: boolean;
  reason: Reason | null;
  simulated: boolean;
}

export interface ToolControl {
  key: string;
  label: string;
  min: number;
  max: number;
  default: number;
}

export interface ToolInfo {
  id: string;
  name: string;
  engines: Record<EngineId, {
    available: boolean;
    reason: Reason | null;
    needsMarks: boolean;
    controls: ToolControl[];
  }>;
}

/** What this account may do, as the server says it. The page shows it and never decides it. */
export interface Capabilities {
  catalogueVersion: number;
  selectionVersion: number;
  mappingVersion: number;
  plan: "free" | "pro";
  engines: EngineInfo[];
  tools: ToolInfo[];
  pricing: null | { version: string; simulated: boolean; unit: "photo"; credits: Record<EngineId, number> };
  limits: { batchPhotos: number; batchRetryPhotos?: number };
}

const names: Record<EngineId, string> = { local: "Ultimate Retoucher", retouch4me: "Retouch4me Cloud" };

export const capabilitiesKey = ["studio-capabilities"] as const;

export function getCapabilities(signal?: AbortSignal): Promise<Capabilities> {
  return api<Capabilities>("/capabilities/", { signal });
}

export function engineName(id: EngineId): string {
  return names[id];
}

/** The server's answer for an engine. Until there is one, only our own engine is allowed. */
export function engineInfo(capabilities: Capabilities | undefined, id: EngineId): EngineInfo {
  return capabilities?.engines.find((engine) => engine.id === id)
    ?? { id, name: engineName(id), isDefault: id === "local", allowed: id === "local", reason: null, simulated: false };
}

/** Whether Retouch4me Cloud may be chosen, and the words under it when not (none while the answer loads). */
export function cloudGate(capabilities: Capabilities | undefined, failed: boolean): { allowed: boolean; reason: string | null } {
  const { allowed, reason } = engineInfo(capabilities, "retouch4me");
  if (allowed) return { allowed, reason: null };
  const unchecked = failed && !capabilities ? "Retouch4me Cloud couldn’t be checked. Refresh the page to try again." : null;
  return { allowed, reason: reason?.message ?? unchecked };
}
