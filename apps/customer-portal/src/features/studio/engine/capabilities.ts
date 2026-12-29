import { api } from "@founders/api-client";

/** The stored provider values, as the API and staff tools know them; customers see `engineName` (Standard, Premium). */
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

const names: Record<EngineId, string> = { local: "Standard", retouch4me: "Premium" };

/** The company that processes a Premium photo. Named only where the customer is told who gets the photo. */
export const premiumProcessor = "Retouch4me Cloud";

/** Tells the customer, before anything is sent or charged, that Premium leaves our servers. */
export const premiumDisclosure = `Premium sends your photo to a third-party processor (${premiumProcessor}) after you confirm.`;

// Why Premium is closed, by the server's code; its own sentence names the processor, which customers know as Premium.
const closedWords: Record<string, string> = {
  pro_required: "Premium is part of Pro.",
  cloud_off: "Premium is not open yet.",
  vendor_unconfigured: "Premium is not available right now.",
};

/** A sentence from the server in the words customers know: the processing modes, never the engines behind them. */
export function modeWords(text: string): string {
  return text
    .replaceAll("Retouch4me Cloud", "Premium")
    .replace(/Ultimate Retoucher(?: processing| engine)/g, "Standard processing")
    .replace(/\bRetouch4me\b/g, "Premium");
}

/** A server reason as the customer reads it. */
export function reasonText(reason: Reason | null | undefined): string | null {
  if (!reason) return null;
  return closedWords[reason.code] ?? modeWords(reason.message);
}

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

/** Whether Premium may be chosen, and the words under it when not (none while the answer loads). */
export function cloudGate(capabilities: Capabilities | undefined, failed: boolean): { allowed: boolean; reason: string | null } {
  const { allowed, reason } = engineInfo(capabilities, "retouch4me");
  if (allowed) return { allowed, reason: null };
  const unchecked = failed && !capabilities ? "Premium couldn’t be checked. Refresh the page to try again." : null;
  return { allowed, reason: reasonText(reason) ?? unchecked };
}
