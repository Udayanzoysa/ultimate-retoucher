import { reasonText } from "../src/shared/catalogue.ts";

/** What `GET app/capabilities/` answers (without the tools, which the app has its own copy of). A free account by default. */
export function capabilitiesBody(over: { plan?: "free" | "pro"; allowed?: boolean; pricing?: null } = {}) {
  const { plan = "free", allowed = false } = over;
  return {
    catalogueVersion: 1, selectionVersion: 1, mappingVersion: 1, plan,
    engines: [
      { id: "local", name: "Ultimate Retoucher", isDefault: true, allowed: true, reason: null, simulated: false },
      {
        id: "retouch4me", name: "Retouch4me Cloud", isDefault: false, allowed, simulated: true,
        reason: allowed ? null : { code: "pro_required", message: reasonText("pro_required") },
      },
    ],
    tools: [],
    pricing: over.pricing === null ? null : { version: "staging-1", simulated: true, unit: "photo", credits: { local: 1, retouch4me: 2 } },
    limits: { batchPhotos: 2000 },
  };
}
