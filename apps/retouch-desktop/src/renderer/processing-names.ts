import type { EngineId } from "../shared/catalogue.ts";

export const PROCESSING_NAMES = { local: "Standard", retouch4me: "Premium" } satisfies Record<EngineId, string>;
