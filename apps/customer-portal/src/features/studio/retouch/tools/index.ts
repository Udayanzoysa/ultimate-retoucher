import { blemishTool } from "./blemish.ts";
import { colourCorrectionTool } from "./colour-correction.ts";
import { dodgeBurnTool } from "./dodge-burn.ts";
import { eyeBrillianceTool } from "./eye-brilliance.ts";
import { eyeVesselsTool } from "./eye-vessels.ts";
import { fabricTool } from "./fabric.ts";
import { referenceMatchTool } from "./reference-match.ts";
import { skinMaskTool } from "./skin-mask.ts";
import { skinTool } from "./skin.ts";
import { volumeTool } from "./volume.ts";
import type { RetouchToolDef } from "./types.ts";

export type { RetouchToolDef } from "./types.ts";

export const retouchTools: Record<string, RetouchToolDef> = {
  [skinTool.code]: skinTool,
  [dodgeBurnTool.code]: dodgeBurnTool,
  [volumeTool.code]: volumeTool,
  [blemishTool.code]: blemishTool,
  [fabricTool.code]: fabricTool,
  [eyeVesselsTool.code]: eyeVesselsTool,
  [eyeBrillianceTool.code]: eyeBrillianceTool,
  [colourCorrectionTool.code]: colourCorrectionTool,
  [referenceMatchTool.code]: referenceMatchTool,
  [skinMaskTool.code]: skinMaskTool,
};

/** Whether this operation saves a mask of the photo instead of a new version of it. */
export function savesMask(code: string | undefined): boolean {
  return code !== undefined && retouchTools[code]?.output === "mask";
}
