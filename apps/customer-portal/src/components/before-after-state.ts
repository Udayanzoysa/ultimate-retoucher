export type Side = "original" | "result";
export type CompareViewMode = "split" | "original" | "result";

export function otherSide(side: Side): Side {
  return side === "original" ? "result" : "original";
}

export function sideLabel(side: Side): "Original" | "Result" {
  return side === "original" ? "Original" : "Result";
}

export function clampSplit(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function stepSplit(current: number, delta: number): number {
  return clampSplit(clampSplit(current) + delta);
}

export function viewModeLabel(mode: CompareViewMode): "Split" | "Original" | "Result" {
  if (mode === "split") return "Split";
  return sideLabel(mode);
}

