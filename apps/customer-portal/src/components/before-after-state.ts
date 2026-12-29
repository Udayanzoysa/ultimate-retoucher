export type Side = "original" | "result";

export function otherSide(side: Side): Side {
  return side === "original" ? "result" : "original";
}

export function sideLabel(side: Side): "Original" | "Result" {
  return side === "original" ? "Original" : "Result";
}
