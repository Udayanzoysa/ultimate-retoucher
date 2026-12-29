/**
 * The tools as Retouch4me Cloud uses them: which controls the panel shows and what they change. A photo's ticks and
 * amounts are the same on both engines, but for Eye Brilliance's amount: the cloud takes more, so one set there is kept
 * apart (`eyeBrillianceAmount`). Pure, free of React and of the bridge.
 */
import { toolEntry, type CatalogueControl, type CatalogueToolId } from "../shared/catalogue.ts";
import { CLOUD_TOOL_IDS, isCloudTool, type CloudTools } from "../shared/cloud-tools.ts";
import type { RetouchSettings } from "../shared/retouch.ts";
import { storedValues } from "../shared/selection.ts";
import { sameSettings } from "./retouch-history.ts";

/** Both sides of a photo's tools. */
export type ToolValues = { retouch: RetouchSettings; cloud: CloudTools };

/** The controls of a tool in the cloud. */
export const cloudControls = (id: CatalogueToolId): readonly CatalogueControl[] => toolEntry(id).retouch4me.controls;

export const isTicked = ({ retouch, cloud }: ToolValues, id: CatalogueToolId): boolean => (isCloudTool(id) ? cloud[id] : retouch[id]).on;

/** What the control shows: the stored value, or the nearest one the cloud takes, which is the one used. */
export function cloudValue({ retouch, cloud }: ToolValues, id: CatalogueToolId, key: string): number {
  if (key === "warmth") return cloud.dodgeBurnWarmth;
  const { min, max } = cloudControls(id).find((control) => control.key === key)!;
  return Math.min(max, Math.max(min, storedValues(retouch, cloud, id, "retouch4me").amount));
}

function withPart(values: ToolValues, id: CatalogueToolId, part: { on: boolean } | { amount: number }): ToolValues {
  return isCloudTool(id)
    ? { ...values, cloud: { ...values.cloud, [id]: { ...values.cloud[id], ...part } } }
    : { ...values, retouch: { ...values.retouch, [id]: { ...values.retouch[id], ...part } } };
}

export const withTick = (values: ToolValues, id: CatalogueToolId, on: boolean): ToolValues => withPart(values, id, { on });

export function withCloudValue(values: ToolValues, id: CatalogueToolId, key: string, value: number): ToolValues {
  if (key === "warmth") return { ...values, cloud: { ...values.cloud, dodgeBurnWarmth: value } };
  if (id === "eyeBrilliance") return { ...values, cloud: { ...values.cloud, eyeBrillianceAmount: value } };
  return withPart(values, id, { amount: value });
}

export const atCloudDefaults = (values: ToolValues, id: CatalogueToolId): boolean =>
  cloudControls(id).every((control) => cloudValue(values, id, control.key) === control.default);

/** ↺: the controls shown go back; the tick and everything only our own engine uses stay. */
export const withCloudDefaults = (values: ToolValues, id: CatalogueToolId): ToolValues =>
  cloudControls(id).reduce((now, control) => withCloudValue(now, id, control.key, control.default), values);

export const sameCloud = (a: CloudTools, b: CloudTools): boolean =>
  a.dodgeBurnWarmth === b.dodgeBurnWarmth && a.eyeBrillianceAmount === b.eyeBrillianceAmount && CLOUD_TOOL_IDS.every((id) => a[id].on === b[id].on && a[id].amount === b[id].amount);

export const sameValues = (a: ToolValues, b: ToolValues): boolean => sameSettings(a.retouch, b.retouch) && sameCloud(a.cloud, b.cloud);
