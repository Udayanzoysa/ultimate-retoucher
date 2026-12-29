import { engineInfo, engineName, type Capabilities, type EngineId } from "./capabilities.ts";
import { processingLabel } from "../api.ts";
import { costWords } from "../panel/sections.ts";

/** One row of the Standard / Premium choice. */
export type ModeOption = {
  value: EngineId;
  name: string;
  /** Where the photo is processed, and the price when the server gave one. */
  detail: string;
  /** Why the mode can't be chosen; said in place of the detail. */
  reason: string | null;
  disabled: boolean;
};

const places: Record<EngineId, string> = { local: "On our servers", retouch4me: "Third-party processor" };

function price(engine: EngineId, capabilities: Pick<Capabilities, "pricing"> | undefined): string | null {
  const credits = capabilities?.pricing?.credits[engine];
  if (credits === undefined) return null;
  return credits ? `${costWords(credits)} a photo` : costWords(credits);
}

/**
 * The same two rows wherever a mode is chosen: one photo, a batch or a single tool. The server decides what is allowed;
 * `prices` is off where the tool has its own price beside its name.
 */
export function modeOptions({ capabilities, cloudAllowed, cloudReason, localAvailable = true, prices = true }: {
  capabilities: Capabilities | undefined;
  cloudAllowed: boolean;
  cloudReason: string | null;
  localAvailable?: boolean;
  prices?: boolean;
}): ModeOption[] {
  const detail = (engine: EngineId) => [places[engine], prices ? price(engine, capabilities) : null].filter(Boolean).join(" · ");
  return [
    {
      value: "local", name: engineName("local"), detail: detail("local"),
      reason: localAvailable ? null : "This tool is not available with Standard yet.", disabled: !localAvailable,
    },
    {
      value: "retouch4me",
      name: processingLabel({ processingProvider: "retouch4me", isSimulated: engineInfo(capabilities, "retouch4me").simulated }),
      detail: detail("retouch4me"), reason: cloudAllowed ? null : cloudReason, disabled: !cloudAllowed,
    },
  ];
}
