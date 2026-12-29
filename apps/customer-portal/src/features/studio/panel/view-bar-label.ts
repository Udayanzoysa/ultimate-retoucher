export type StageShows = {
  editor: string | null;
  live: boolean;
  /** Compare (Before and After side by side) is on. */
  compare: boolean;
  comparing: boolean;
  adjusting: boolean;
  version: string | null;
};

export function viewBarLabel(stage: StageShows): string {
  if (stage.editor) return stage.editor;
  if (stage.live && stage.compare) return "Compare";
  if (stage.live) return stage.comparing ? "Original" : "Live preview";
  if (stage.adjusting) return "Adjustment preview";
  return stage.version ?? "";
}

export function brushEditorName(fabric: boolean): string {
  return fabric ? "Fabric Brush" : "Spot Heal";
}
