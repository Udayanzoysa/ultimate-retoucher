import type { RetouchToolDef } from "./tools/types.ts";

type Keyed = Pick<RetouchToolDef, "sliderKeys" | "choices">;

/** A stored value of 50 or more is the second option (on). */
export function choiceIsOn(value: number): boolean {
  return value >= 50;
}

/** What a control writes: 0 or 100. */
export function choiceValue(on: boolean): 0 | 100 {
  return on ? 100 : 0;
}

/** The key shown in the view bar (a choice of kind "view"), if the tool has one. */
export function viewKey(tool: Keyed): string | undefined {
  return tool.sliderKeys.find((key) => tool.choices?.[key]?.kind === "view");
}

/** The keys that stay in the tool's section: every slider key but the view key. */
export function panelKeys(tool: Keyed): string[] {
  return tool.sliderKeys.filter((key) => tool.choices?.[key]?.kind !== "view");
}
